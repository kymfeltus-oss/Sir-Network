"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  DIAGNOSTICS_TARGET,
  candidateInfo,
  createDirectCameraClientId,
  createDirectCameraPeer,
  createRtcLogger,
  createSignalCursor,
  describeIceServers,
  instrumentPeer,
  loadIceServers,
  shortId,
  type DirectCameraSignal,
  type StoredCameraSignal,
} from "@/lib/live/direct-camera";

type OwnerCameraPublisherProps = {
  liveChannel: string;
  browserChannel: string;
  sessionId: string;
};

type PublisherStatus = "idle" | "starting" | "live" | "error";

const VIDEO_CAPTURE_PROFILES: MediaTrackConstraints[] = [
  {
    facingMode: { ideal: "user" },
    width: { ideal: 1920, max: 1920 },
    height: { ideal: 1080, max: 1080 },
    frameRate: { ideal: 30, max: 30 },
  },
  {
    facingMode: { ideal: "user" },
    width: { ideal: 1280, max: 1280 },
    height: { ideal: 720, max: 720 },
    frameRate: { ideal: 30, max: 30 },
  },
  { facingMode: { ideal: "user" }, frameRate: { ideal: 30, max: 30 } },
];

const AUDIO_CAPTURE_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: { ideal: true },
  noiseSuppression: { ideal: true },
  autoGainControl: { ideal: true },
};

function errorName(error: unknown) {
  return error && typeof error === "object" && "name" in error && typeof error.name === "string"
    ? error.name
    : "UnknownError";
}

function captureErrorMessage(error: unknown) {
  const name = errorName(error);
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Camera and microphone permission was denied. Allow both for this Production site, then try again.";
  }
  if (name === "NotFoundError") {
    return "No camera and microphone were found on this device.";
  }
  if (name === "NotReadableError") {
    return "The camera or microphone is already in use by another app or browser tab.";
  }
  if (name === "OverconstrainedError") {
    return "This device could not provide a compatible camera profile.";
  }
  return error instanceof Error ? error.message : "Unable to open the camera and microphone.";
}

async function requestCameraStream() {
  let lastError: unknown = null;
  for (const video of VIDEO_CAPTURE_PROFILES) {
    try {
      return await navigator.mediaDevices.getUserMedia({ video, audio: AUDIO_CAPTURE_CONSTRAINTS });
    } catch (error) {
      lastError = error;
      const name = errorName(error);
      if (name !== "OverconstrainedError" && name !== "NotFoundError") throw error;
    }
  }
  throw lastError ?? new Error("Unable to open the camera and microphone.");
}

async function tuneVideoSender(
  peer: RTCPeerConnection,
  stream: MediaStream,
  log: (event: string, data?: Record<string, unknown>) => void,
) {
  const track = stream.getVideoTracks()[0];
  const sender = peer.getSenders().find((entry) => entry.track?.kind === "video");
  if (!track || !sender) return;

  const settings = track.getSettings();
  const highResolution = (settings.width ?? 0) >= 1600 || (settings.height ?? 0) >= 1080;
  const parameters = sender.getParameters();
  parameters.encodings ??= [{}];
  parameters.encodings = parameters.encodings.map((encoding) => ({
    ...encoding,
    maxBitrate: highResolution ? 4_500_000 : 2_500_000,
    maxFramerate: 30,
    scaleResolutionDownBy: 1,
  }));

  try {
    await sender.setParameters(parameters);
    log("video-sender-quality", {
      width: settings.width ?? null,
      height: settings.height ?? null,
      bitrate: highResolution ? 4_500_000 : 2_500_000,
    });
  } catch (error) {
    log("video-sender-quality-defaulted", { error: errorName(error) });
  }
}

/** One peer connection per viewer id, kept for the life of that viewer's attempt. */
type ViewerPeer = {
  peer: RTCPeerConnection;
  offerId: string;
  pendingIce: RTCIceCandidateInit[];
  connected: boolean;
  timer: ReturnType<typeof setTimeout> | null;
};

const VIEWER_CONNECT_TIMEOUT_MS = 45_000;
const VIEWER_DISCONNECT_GRACE_MS = 15_000;
const STALE_VIEWER_READY_MS = 30_000;

export default function OwnerCameraPublisher({
  liveChannel,
  browserChannel,
  sessionId,
}: OwnerCameraPublisherProps) {
  const publisherIdRef = useRef(createDirectCameraClientId("owner-publisher"));
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, ViewerPeer>>(new Map());
  const offerInFlightRef = useRef<Set<string>>(new Set());
  const iceServersRef = useRef<RTCIceServer[] | null>(null);
  const browserChannelRef = useRef<BroadcastChannel | null>(null);
  const signalCursorRef = useRef(createSignalCursor());
  const lastPollStatusRef = useRef<number | null>(null);
  const sessionClearedRef = useRef(false);
  const sessionActivationRef = useRef<Promise<void> | null>(null);
  const sessionActivatedRef = useRef(false);
  const unmountCleanupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(false);
  const publishingActiveRef = useRef(false);
  const [status, setStatus] = useState<PublisherStatus>("idle");
  const [message, setMessage] = useState("Ready to publish from owner camera.");
  const [viewerCount, setViewerCount] = useState(0);

  const postSignal = useCallback((payload: DirectCameraSignal, targetId: string | null) => {
    void fetch("/api/live/signaling", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channel: liveChannel, sessionId, senderId: publisherIdRef.current, targetId, payload }),
    }).catch(() => undefined);
  }, [liveChannel, sessionId]);

  const sendSignal = useCallback((payload: DirectCameraSignal) => {
    postSignal(payload, "targetId" in payload ? payload.targetId : "viewerId" in payload ? payload.viewerId : null);
    browserChannelRef.current?.postMessage(payload);
  }, [postSignal]);

  const logRef = useRef(createRtcLogger("publisher", () => publisherIdRef.current, () => undefined));
  useEffect(() => {
    logRef.current = createRtcLogger("publisher", () => publisherIdRef.current, (payload) => postSignal(payload, DIAGNOSTICS_TARGET));
  }, [postSignal]);
  const log = useCallback((event: string, data?: Record<string, unknown>) => logRef.current(event, data), []);

  const clearSessionOnServer = useCallback(async () => {
    if (sessionClearedRef.current) return;
    sessionClearedRef.current = true;
    try {
      await fetch("/api/owner/publisher/session", {
        method: "DELETE",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ sessionId }),
      });
    } catch (error) {
      console.warn("[owner-camera] unable to clear publisher session:", error);
    }
  }, [sessionId]);

  const updateViewerCount = useCallback(() => {
    let connected = 0;
    peersRef.current.forEach((entry) => {
      if (entry.connected) connected += 1;
    });
    setViewerCount(connected);
  }, []);

  const closePeer = useCallback((viewerId: string, reason: string) => {
    offerInFlightRef.current.delete(viewerId);
    const entry = peersRef.current.get(viewerId);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    entry.peer.close();
    peersRef.current.delete(viewerId);
    log("peer-closed", { viewer: shortId(viewerId), reason });
    updateViewerCount();
  }, [log, updateViewerCount]);

  const applyRemoteIce = useCallback(async (viewerId: string, entry: ViewerPeer, candidate: RTCIceCandidateInit) => {
    try {
      await entry.peer.addIceCandidate(candidate);
      log("remote-ice-applied", { viewer: shortId(viewerId), ...candidateInfo(candidate) });
    } catch (error) {
      log("remote-ice-failed", { viewer: shortId(viewerId), ...candidateInfo(candidate), error: error instanceof Error ? error.name : "unknown" });
    }
  }, [log]);

  const createOfferForViewer = useCallback(
    async (viewerId: string) => {
      const stream = streamRef.current;
      if (!stream) {
        log("viewer-ready-ignored", { viewer: shortId(viewerId), reason: "no-local-stream" });
        return;
      }

      // A viewer that already has a live peer keeps it: a repeated viewer-ready must not tear the connection down.
      const existing = peersRef.current.get(viewerId);
      if (existing && existing.peer.connectionState !== "failed" && existing.peer.connectionState !== "closed") {
        log("viewer-ready-duplicate", { viewer: shortId(viewerId), connectionState: existing.peer.connectionState });
        return;
      }
      if (offerInFlightRef.current.has(viewerId)) return;
      offerInFlightRef.current.add(viewerId);
      if (existing) closePeer(viewerId, "replaced-after-failure");

      const iceServers = iceServersRef.current ?? (await loadIceServers());
      const peer = createDirectCameraPeer(iceServers);
      const entry: ViewerPeer = { peer, offerId: createDirectCameraClientId("offer"), pendingIce: [], connected: false, timer: null };
      peersRef.current.set(viewerId, entry);
      instrumentPeer(peer, (event, data) => log(event, { viewer: shortId(viewerId), ...data }));

      // A peer that never connects (viewer left before answering) is dropped instead of lingering.
      entry.timer = setTimeout(() => {
        if (peersRef.current.get(viewerId) === entry && !entry.connected) closePeer(viewerId, "connect-timeout");
      }, VIEWER_CONNECT_TIMEOUT_MS);

      try {
        stream.getTracks().forEach((track) => peer.addTrack(track, stream));
        await tuneVideoSender(peer, stream, (event, data) => log(event, { viewer: shortId(viewerId), ...data }));
        peer.addEventListener("icecandidate", (event) => {
          if (peersRef.current.get(viewerId) !== entry) return;
          if (!event.candidate) {
            log("local-ice-complete", { viewer: shortId(viewerId) });
            return;
          }
          log("local-ice", { viewer: shortId(viewerId), ...candidateInfo(event.candidate) });
          sendSignal({
            type: "ice",
            targetId: viewerId,
            senderId: publisherIdRef.current,
            offerId: entry.offerId,
            candidate: event.candidate.toJSON(),
          });
        });
        peer.addEventListener("connectionstatechange", () => {
          if (peersRef.current.get(viewerId) !== entry) return;
          const state = peer.connectionState;
          if (state === "connected") {
            if (entry.timer) clearTimeout(entry.timer);
            entry.timer = null;
            entry.connected = true;
            updateViewerCount();
          } else if (state === "disconnected") {
            // Often transient (network switch, brief loss): give ICE time to recover before closing.
            entry.connected = false;
            updateViewerCount();
            if (entry.timer) clearTimeout(entry.timer);
            entry.timer = setTimeout(() => {
              if (peersRef.current.get(viewerId) === entry && peer.connectionState !== "connected") closePeer(viewerId, "disconnected-timeout");
            }, VIEWER_DISCONNECT_GRACE_MS);
          } else if (state === "failed" || state === "closed") {
            closePeer(viewerId, state);
          }
        });

        const offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        log("offer-created", { viewer: shortId(viewerId), offerId: shortId(entry.offerId) });
        sendSignal({
          type: "offer",
          viewerId,
          publisherId: publisherIdRef.current,
          offerId: entry.offerId,
          sdp: offer,
        });
        log("offer-sent", { viewer: shortId(viewerId) });
      } catch (error) {
        log("offer-failed", { viewer: shortId(viewerId), error: error instanceof Error ? error.name : "unknown" });
        closePeer(viewerId, "offer-failed");
      } finally {
        offerInFlightRef.current.delete(viewerId);
      }
    },
    [closePeer, log, sendSignal, updateViewerCount],
  );

  const handleSignal = useCallback(
    async (payload: DirectCameraSignal, created?: number) => {
      if (payload.type === "viewer-ready") {
        // On a fresh page the first read returns every viewer-ready kept on the channel; skip long-gone viewers.
        if (created !== undefined && signalCursorRef.current.latest() - created > STALE_VIEWER_READY_MS) return;
        log("viewer-ready-received", { viewer: shortId(payload.viewerId) });
        void createOfferForViewer(payload.viewerId);
        return;
      }

      if (payload.type === "answer") {
        if (payload.publisherId !== publisherIdRef.current) return;
        const entry = peersRef.current.get(payload.viewerId);
        if (!entry) {
          log("answer-ignored", { viewer: shortId(payload.viewerId), reason: "no-peer" });
          return;
        }
        if (payload.offerId && payload.offerId !== entry.offerId) {
          log("answer-ignored", { viewer: shortId(payload.viewerId), reason: "different-offer" });
          return;
        }
        if (entry.peer.signalingState !== "have-local-offer") {
          log("answer-ignored", { viewer: shortId(payload.viewerId), reason: `signaling-${entry.peer.signalingState}` });
          return;
        }
        try {
          await entry.peer.setRemoteDescription(new RTCSessionDescription(payload.sdp));
          log("answer-applied", { viewer: shortId(payload.viewerId), queuedIce: entry.pendingIce.length });
          for (const candidate of entry.pendingIce.splice(0)) await applyRemoteIce(payload.viewerId, entry, candidate);
        } catch (error) {
          log("answer-failed", { viewer: shortId(payload.viewerId), error: error instanceof Error ? error.name : "unknown" });
        }
        return;
      }

      if (payload.type === "ice") {
        // "publisher" is what viewer pages built before this fix used as the target.
        if (payload.targetId !== publisherIdRef.current && payload.targetId !== "publisher") return;
        const entry = peersRef.current.get(payload.senderId);
        if (!entry || entry.peer.signalingState === "closed") {
          log("remote-ice-ignored", { viewer: shortId(payload.senderId), reason: "no-peer" });
          return;
        }
        if (payload.offerId && payload.offerId !== entry.offerId) {
          log("remote-ice-ignored", { viewer: shortId(payload.senderId), reason: "different-offer" });
          return;
        }
        if (!entry.peer.remoteDescription) {
          // The viewer's candidates can arrive before its answer; keep them until the answer is applied.
          entry.pendingIce.push(payload.candidate);
          log("remote-ice-queued", { viewer: shortId(payload.senderId), ...candidateInfo(payload.candidate) });
          return;
        }
        await applyRemoteIce(payload.senderId, entry, payload.candidate);
      }
    },
    [applyRemoteIce, createOfferForViewer, log],
  );

  const stopPublishing = useCallback(() => {
    if (unmountCleanupTimerRef.current) {
      clearTimeout(unmountCleanupTimerRef.current);
      unmountCleanupTimerRef.current = null;
    }
    publishingActiveRef.current = false;
    sessionActivatedRef.current = false;
    sendSignal({ type: "publisher-offline", publisherId: publisherIdRef.current });
    peersRef.current.forEach((entry) => {
      if (entry.timer) clearTimeout(entry.timer);
      entry.peer.close();
    });
    peersRef.current.clear();
    offerInFlightRef.current.clear();
    setViewerCount(0);
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    browserChannelRef.current?.close();
    browserChannelRef.current = null;
    void clearSessionOnServer();
    log("publisher-stopped");
    if (mountedRef.current) {
      setStatus("idle");
      setMessage("Owner camera stopped.");
    }
  }, [clearSessionOnServer, log, sendSignal]);

  const activatePublisherSession = useCallback(async () => {
    if (!publishingActiveRef.current || sessionActivatedRef.current) return;
    if (sessionActivationRef.current) return sessionActivationRef.current;

    const activation = (async () => {
      const response = await fetch("/api/owner/publisher/session", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ sessionId }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; reason?: string };
      if (!response.ok) {
        const activationError = new Error(data.error ?? "Publisher session could not connect.");
        (activationError as Error & { reason?: string }).reason = data.reason;
        throw activationError;
      }
      if (!publishingActiveRef.current) return;
      sessionActivatedRef.current = true;
      log("publisher-session-active");
      if (mountedRef.current) {
        setStatus("live");
        setMessage(`Publishing on session ${sessionId}. Keep this page open.`);
      }
    })();

    sessionActivationRef.current = activation;
    try {
      await activation;
    } finally {
      if (sessionActivationRef.current === activation) sessionActivationRef.current = null;
    }
  }, [log, sessionId]);

  // One polling loop for the whole publishing session. It must not restart on the starting -> live status
  // change, or two loops briefly process the same signals and answer one offer with another peer.
  const signalingActive = status === "starting" || status === "live";
  useEffect(() => {
    if (!signalingActive) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function pollSignals() {
      if (cancelled) return;
      try {
        const cursor = signalCursorRef.current;
        const response = await fetch(
          `/api/live/signaling?channel=${encodeURIComponent(liveChannel)}&targetId=${encodeURIComponent(publisherIdRef.current)}&sessionId=${encodeURIComponent(sessionId)}&after=${cursor.after()}`,
          { credentials: "include", cache: "no-store" },
        );
        if (lastPollStatusRef.current !== response.status) {
          lastPollStatusRef.current = response.status;
          log("signal-poll-status", { status: response.status });
        }
        if (response.ok) {
          const data = (await response.json()) as { signals?: StoredCameraSignal[] };
          // Accept the whole batch first so the stale viewer-ready check compares against the newest signal.
          const fresh = (data.signals ?? []).filter((signal) => cursor.accept(signal));
          for (const signal of fresh) {
            if (cancelled) break;
            await handleSignal(signal.payload, signal.created);
          }
        }
      } catch {
        // A transient signaling read failure must not tear down an already-local camera preview.
      }
      if (!cancelled) timer = setTimeout(() => void pollSignals(), 750);
    }

    void pollSignals();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [handleSignal, liveChannel, log, sessionId, signalingActive]);

  // iOS pauses camera capture in background tabs; record it so a frozen feed can be explained.
  useEffect(() => {
    if (!signalingActive) return;
    const onVisibility = () => log("page-visibility", { state: document.visibilityState });
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [log, signalingActive]);

  const startPublishing = useCallback(async () => {
    if (publishingActiveRef.current) return;
    setStatus("starting");
    setMessage("Requesting camera and microphone...");
    sessionClearedRef.current = false;
    publishingActiveRef.current = true;

    try {
      const [stream, iceServers] = await Promise.all([requestCameraStream(), loadIceServers()]);
      iceServersRef.current = iceServers;
      log("ice-servers", describeIceServers(iceServers));
      if (!publishingActiveRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const captureSettings = stream.getVideoTracks()[0]?.getSettings();
      log("capture-settings", {
        width: captureSettings?.width ?? null,
        height: captureSettings?.height ?? null,
        frameRate: captureSettings?.frameRate ?? null,
        facingMode: captureSettings?.facingMode ?? null,
      });
      for (const track of stream.getTracks()) {
        log("local-track", { kind: track.kind, readyState: track.readyState, muted: track.muted });
        for (const event of ["mute", "unmute", "ended"] as const) {
          track.addEventListener(event, () => log(`local-track-${event}`, { kind: track.kind }));
        }
      }

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }

      if (!publishingActiveRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        if (videoRef.current) videoRef.current.srcObject = null;
        return;
      }

      sendSignal({ type: "publisher-online", publisherId: publisherIdRef.current });
      log("publisher-online", { session: shortId(sessionId) });
      void activatePublisherSession().catch((error) => {
        stopPublishing();
        setStatus("error");
        if (error instanceof Error && (error as Error & { reason?: string }).reason === "PUBLISHER_SESSION_NOT_ACTIVE") {
          setMessage("This camera session expired or was replaced. Refresh the camera session and try again.");
          return;
        }
        setMessage(error instanceof Error ? error.message : "Publisher session could not connect.");
      });
      if ("BroadcastChannel" in window) {
        const bc = new BroadcastChannel(browserChannel);
        bc.onmessage = (event: MessageEvent<DirectCameraSignal>) => {
          void handleSignal(event.data);
        };
        browserChannelRef.current = bc;
        bc.postMessage({
          type: "publisher-online",
          publisherId: publisherIdRef.current,
        } satisfies DirectCameraSignal);
      }

    } catch (error) {
      console.error("[owner-camera]", error);
      log("publisher-start-failed", { error: error instanceof Error ? error.name : "unknown" });
      stopPublishing();
      setStatus("error");
      setMessage(captureErrorMessage(error));
    }
  }, [activatePublisherSession, browserChannel, handleSignal, log, sendSignal, sessionId, stopPublishing]);

  useEffect(() => {
    mountedRef.current = true;
    if (unmountCleanupTimerRef.current) {
      clearTimeout(unmountCleanupTimerRef.current);
      unmountCleanupTimerRef.current = null;
    }

    return () => {
      mountedRef.current = false;
      unmountCleanupTimerRef.current = setTimeout(() => {
        unmountCleanupTimerRef.current = null;
        if (!mountedRef.current) stopPublishing();
      }, 250);
    };
  }, [stopPublishing]);

  return (
    <main className="min-h-dvh bg-black text-white">
      <div className="flex min-h-dvh flex-col">
        <header className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div>
            <p className="font-ui text-[0.62rem] font-bold uppercase tracking-[0.22em] text-brand-blue">
              Owner Camera
            </p>
            <h1 className="font-headline text-xl uppercase tracking-[0.08em]">Browser Publisher</h1>
          </div>
          {/* New tab: leaving this page stops the camera and ends the camera session. */}
          <Link
            href="/owner/control"
            target="_blank"
            rel="noopener"
            className="font-ui text-[0.62rem] font-bold uppercase tracking-[0.14em] text-white/60"
          >
            Control Room
          </Link>
        </header>

        <section className="flex flex-1 flex-col gap-4 p-4">
          <div className="relative min-h-[55dvh] overflow-hidden rounded-lg border border-white/10 bg-black">
            <video
              ref={videoRef}
              className="h-full min-h-[55dvh] w-full object-contain"
              style={{ filter: "saturate(1.18) contrast(1.04) brightness(1.02)" }}
              autoPlay
              muted
              playsInline
            />
          </div>

          <div className="rounded-lg border border-white/10 bg-white/[0.04] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="font-ui text-[0.62rem] font-bold uppercase tracking-[0.16em] text-brand-blue">
                Publisher status
              </p>
              <span
                className={`rounded-full border px-2.5 py-1 font-ui text-[0.58rem] font-bold uppercase tracking-[0.14em] ${
                  status === "live"
                    ? "border-emerald-400/40 bg-emerald-500/10 text-emerald-300"
                    : status === "error"
                      ? "border-red-400/40 bg-red-500/10 text-red-300"
                      : status === "starting"
                        ? "border-amber-400/40 bg-amber-500/10 text-amber-300"
                        : "border-white/15 bg-white/[0.04] text-white/55"
                }`}
              >
                {status === "live" ? "Connected" : status}
              </span>
            </div>
            <p aria-live="polite" className="mt-3 font-body text-sm text-white/85">{message}</p>
            {status === "live" ? (
              <p className="mt-2 font-body text-xs text-emerald-200/75">
                Camera is connected. Open the Control Room (new tab) and click “Go Live (Camera)”, then come back and keep this page open.
              </p>
            ) : status === "starting" ? (
              <p className="mt-2 font-body text-xs text-amber-200/75">
                Keep this page open while the publisher session connects.
              </p>
            ) : null}
            <p className="mt-2 font-body text-xs text-white/50">Connected viewers: {viewerCount}</p>
            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => void startPublishing()}
                disabled={status === "starting" || status === "live"}
                className="min-h-11 rounded-full bg-brand-blue px-5 font-ui text-[0.68rem] font-bold uppercase tracking-[0.14em] text-black disabled:opacity-50"
              >
                {status === "starting" ? "Starting..." : "Start Camera"}
              </button>
              <button
                type="button"
                onClick={stopPublishing}
                disabled={status === "idle"}
                className="min-h-11 rounded-full border border-white/15 px-5 font-ui text-[0.68rem] font-bold uppercase tracking-[0.14em] text-white disabled:opacity-50"
              >
                Stop
              </button>
              {status === "live" ? (
                <Link
                  href="/owner/control"
                  target="_blank"
                  rel="noopener"
                  className="inline-flex min-h-11 items-center rounded-full bg-brand-blue px-5 font-ui text-[0.68rem] font-bold uppercase tracking-[0.14em] text-black"
                >
                  Continue to Control Room
                </Link>
              ) : null}
              {status === "error" ? (
                <Link
                  href="/owner/publish/camera"
                  className="inline-flex min-h-11 items-center rounded-full bg-white px-5 font-ui text-[0.68rem] font-bold uppercase tracking-[0.14em] text-black"
                >
                  Refresh Camera Session
                </Link>
              ) : null}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
