"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { Gift, Radio, SlidersHorizontal, X } from "lucide-react";
import {
  DIAGNOSTICS_TARGET,
  PUBLISHER_HEARTBEAT_MS,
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
import { useHostFeed, useBroadcastLive } from "@/app/owner/publish/camera/useHostFeed";
import { recordingSupported, useLocalRecording } from "@/app/owner/publish/camera/useLocalRecording";
import { useSendQuality } from "@/app/owner/publish/camera/useSendQuality";
import GiftAnimationLayer from "@/app/live/overlay/GiftAnimationLayer";
import LiveChatOverlay from "@/app/live/overlay/LiveChatOverlay";
import LiveGiftDrawer from "@/app/live/overlay/LiveGiftDrawer";
import publisherStyles from "./OwnerCameraPublisher.module.css";
import streamerStyles from "@/app/live/StreamerPov.module.css";

type OwnerCameraPublisherProps = {
  liveChannel: string;
  browserChannel: string;
  sessionId: string;
};

type PublisherStatus = "idle" | "starting" | "live" | "error";
type FacingMode = "user" | "environment";
const CAMERA_START_TIMEOUT_MS = 8_000;
const CAMERA_START_TIMEOUT_MESSAGE = "Camera startup timed out. Open this page in Safari and tap Start Camera.";

function videoCaptureProfiles(facingMode: FacingMode): MediaTrackConstraints[] {
  return [
    {
      facingMode: { ideal: facingMode },
    },
    {
      facingMode: { ideal: facingMode },
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 30 },
    },
    { facingMode: { ideal: facingMode } },
    {},
  ];
}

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

function formatElapsed(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return `${hours > 0 ? `${String(hours).padStart(2, "0")}:` : ""}${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

function requestUserMediaWithTimeout(constraints: MediaStreamConstraints): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    return Promise.reject(new Error("Camera access is unavailable in this browser. Open this page in Safari and tap Start Camera."));
  }

  return new Promise<MediaStream>((resolve, reject) => {
    let settled = false;
    const timeoutId = window.setTimeout(() => {
      settled = true;
      reject(new Error(CAMERA_START_TIMEOUT_MESSAGE));
    }, CAMERA_START_TIMEOUT_MS);

    let request: Promise<MediaStream>;
    try {
      request = navigator.mediaDevices.getUserMedia(constraints);
    } catch (error) {
      window.clearTimeout(timeoutId);
      settled = true;
      reject(error);
      return;
    }

    request.then((stream) => {
      window.clearTimeout(timeoutId);
      if (settled) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      settled = true;
      resolve(stream);
    }).catch((error: unknown) => {
      window.clearTimeout(timeoutId);
      if (!settled) {
        settled = true;
        reject(error);
      }
    });
  });
}

async function requestCameraStream(facingMode: FacingMode, withAudio = true) {
  let lastError: unknown = null;
  for (const video of videoCaptureProfiles(facingMode)) {
    try {
      return await requestUserMediaWithTimeout({ video, audio: withAudio ? AUDIO_CAPTURE_CONSTRAINTS : false });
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
  const browserChannelRef = useRef<BroadcastChannel | null>(null);
  const signalCursorRef = useRef(createSignalCursor());
  const lastPollStatusRef = useRef<number | null>(null);
  const sessionClearedRef = useRef(false);
  const heartbeatStoppedRef = useRef(false);
  const stopHeartbeatLoopRef = useRef<() => void>(() => undefined);
  const sessionActivationRef = useRef<Promise<void> | null>(null);
  const sessionActivatedRef = useRef(false);
  const unmountCleanupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const quickCountdownTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(false);
  const publishingActiveRef = useRef(false);
  const facingModeRef = useRef<FacingMode>("user");
  const [status, setStatus] = useState<PublisherStatus>("idle");
  const [message, setMessage] = useState("Ready to publish from owner camera.");
  const [viewerCount, setViewerCount] = useState(0);
  const [muted, setMuted] = useState(false);
  const [facingMode, setFacingMode] = useState<FacingMode>("user");
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [broadcastRefresh, setBroadcastRefresh] = useState(0);
  const [quickCountdown, setQuickCountdown] = useState<number | null>(null);
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickLive, setQuickLive] = useState(false);
  const [quickMessage, setQuickMessage] = useState("");
  const [hostComposer, setHostComposer] = useState("");
  const [hostChatBusy, setHostChatBusy] = useState(false);
  const [hostChatMessage, setHostChatMessage] = useState("");
  const [giftDrawerOpen, setGiftDrawerOpen] = useState(false);

  const signalingActive = status === "starting" || status === "live";
  const getPeerConnections = useCallback(
    () => Array.from(peersRef.current.entries()).map(([viewerId, entry]) => [viewerId, entry.peer] as [string, RTCPeerConnection]),
    [],
  );
  const hostFeed = useHostFeed(signalingActive);
  const broadcastLive = useBroadcastLive(signalingActive, broadcastRefresh);
  const localRecording = useLocalRecording();
  const quality = useSendQuality(getPeerConnections, signalingActive);

  // Gift and reaction animations come from the shared GiftAnimationLayer (rendered while signaling), which primes
  // from the first real feed response so the room's history never replays.
  useEffect(() => { if (!signalingActive) setGiftDrawerOpen(false); }, [signalingActive]);
  const closeGiftDrawer = useCallback(() => setGiftDrawerOpen(false), []);

  const clearQuickCountdown = useCallback(() => {
    if (quickCountdownTimerRef.current) {
      window.clearInterval(quickCountdownTimerRef.current);
      quickCountdownTimerRef.current = null;
    }
    setQuickCountdown(null);
  }, []);

  const startQuickBroadcast = useCallback(async () => {
    setQuickBusy(true);
    setQuickMessage("Starting the browser camera broadcast…");
    try {
      const response = await fetch("/api/owner/broadcast/go-live", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ mode: "browser_camera" }),
      });
      const data = await response.json().catch(() => ({})) as {
        ok?: boolean;
        message?: string;
        error?: string;
        state?: { is_live?: boolean; publish_mode?: string };
      };
      setBroadcastRefresh((value) => value + 1);
      if (response.ok && data.ok) {
        setQuickLive(true);
        setQuickMessage(data.message || "Broadcast is live.");
        setMessage("Broadcast is live. Keep this publisher page open.");
        return;
      }

      const detail = data.message || data.error || `Quick Go Live failed (${response.status}).`;
      if (response.status === 409 && data.state?.is_live === true && data.state.publish_mode === "browser_camera") {
        setQuickLive(true);
        setQuickMessage("This browser camera broadcast is already live. Status synced.");
        setMessage("This browser camera broadcast is already live. Status synced.");
        return;
      }
      setQuickLive(false);
      setQuickMessage(response.status === 409 ? detail : `Quick Go Live could not start: ${detail}`);
      setMessage(response.status === 409 ? detail : `Quick Go Live could not start: ${detail}`);
    } catch {
      setQuickMessage("Quick Go Live could not reach the broadcast service. Try again.");
      setMessage("Quick Go Live could not reach the broadcast service. Try again.");
    } finally {
      setQuickBusy(false);
    }
  }, []);

  const cancelQuickGoLive = useCallback(() => {
    clearQuickCountdown();
    setQuickBusy(false);
    setQuickMessage("Quick Go Live cancelled.");
  }, [clearQuickCountdown]);

  const beginQuickGoLive = useCallback(() => {
    if (quickBusy || quickCountdown !== null) return;
    if (broadcastLive || quickLive) {
      setQuickLive(true);
      setQuickMessage("The browser camera broadcast is already live.");
      setBroadcastRefresh((value) => value + 1);
      return;
    }
    if (status !== "live" || !streamRef.current || !sessionActivatedRef.current) {
      setQuickMessage("Connect the camera first. Quick Go Live needs a ready browser camera feed.");
      setMessage("Connect the camera first. Quick Go Live needs a ready browser camera feed.");
      return;
    }

    let remaining = 3;
    setQuickBusy(true);
    setQuickMessage("Going live in 3…");
    setQuickCountdown(remaining);
    quickCountdownTimerRef.current = window.setInterval(() => {
      remaining -= 1;
      if (remaining > 0) {
        setQuickCountdown(remaining);
        setQuickMessage(`Going live in ${remaining}…`);
        return;
      }
      clearQuickCountdown();
      void startQuickBroadcast();
    }, 1000);
  }, [broadcastLive, clearQuickCountdown, quickBusy, quickCountdown, quickLive, startQuickBroadcast, status]);

  useEffect(() => () => {
    if (quickCountdownTimerRef.current) window.clearInterval(quickCountdownTimerRef.current);
  }, []);

  useEffect(() => {
    if (broadcastLive) setQuickLive(true);
  }, [broadcastLive]);

  useEffect(() => {
    if (startedAt === null) {
      setElapsedSeconds(0);
      return;
    }
    const update = () => setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);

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
    heartbeatStoppedRef.current = true;
    if (typeof sessionId !== "string" || !sessionId.trim()) return;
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

      // Asked per viewer (cached ~10 min) so a long broadcast never hands out an expired TURN login.
      const iceServers = await loadIceServers(sessionId);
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
    [closePeer, log, sendSignal, sessionId, updateViewerCount],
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
    void localRecording.stop();
    if (unmountCleanupTimerRef.current) {
      clearTimeout(unmountCleanupTimerRef.current);
      unmountCleanupTimerRef.current = null;
    }
    publishingActiveRef.current = false;
    heartbeatStoppedRef.current = true;
    sessionActivatedRef.current = false;
    sendSignal({ type: "publisher-offline", publisherId: publisherIdRef.current });
    peersRef.current.forEach((entry) => {
      if (entry.timer) clearTimeout(entry.timer);
      entry.peer.close();
    });
    peersRef.current.clear();
    offerInFlightRef.current.clear();
    setViewerCount(0);
    setStartedAt(null);
    setMuted(false);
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
  }, [clearSessionOnServer, localRecording.stop, log, sendSignal]);

  const activatePublisherSession = useCallback(async () => {
    if (!publishingActiveRef.current || sessionActivatedRef.current) return;
    if (typeof sessionId !== "string" || !sessionId.trim()) return;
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
        const activationError = new Error(`Camera activation PATCH failed with HTTP ${response.status}: ${data.error ?? "Publisher session could not connect."}`);
        (activationError as Error & { reason?: string }).reason = data.reason;
        throw activationError;
      }
      if (!publishingActiveRef.current) return;
      sessionActivatedRef.current = true;
      setStartedAt(Date.now());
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

  // The server already ended this camera session (lease lapsed, or the page came back after pagehide ended it).
  // Stop the camera without another DELETE and say why.
  const handleSessionGone = useCallback((reason: string, text: string) => {
    sessionClearedRef.current = true;
    log(reason);
    if (publishingActiveRef.current) stopPublishing();
    if (mountedRef.current) {
      setStatus("error");
      setMessage(text);
    }
  }, [log, stopPublishing]);

  // Heartbeat: renews the publisher lease (PUBLISHER_LEASE_MS in lib/live/direct-camera.ts) while this page is open,
  // from session creation on, so a closed or crashed tab takes the broadcast off air instead of leaving it ON AIR.
  const sendHeartbeat = useCallback(async () => {
    if (sessionClearedRef.current || heartbeatStoppedRef.current || typeof sessionId !== "string" || !sessionId.trim() || !publishingActiveRef.current || !sessionActivatedRef.current) return;
    try {
      const response = await fetch("/api/owner/publisher/session", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ sessionId, action: "heartbeat" }),
      });
      if (response.status === 409 && !sessionClearedRef.current) {
        heartbeatStoppedRef.current = true;
        stopHeartbeatLoopRef.current();
        handleSessionGone("publisher-lease-lost", "This camera session expired because the page stopped responding, so the broadcast was ended. Refresh this page to start a new camera session.");
      }
    } catch {
      // A network blip: the next heartbeat retries well before the lease runs out.
    }
  }, [handleSessionGone, sessionId]);
  const sendHeartbeatRef = useRef(sendHeartbeat);
  useEffect(() => { sendHeartbeatRef.current = sendHeartbeat; }, [sendHeartbeat]);

  useEffect(() => {
    const beat = () => void sendHeartbeatRef.current();
    // Background tabs delay this page's own timers, which let the lease run out while the owner was in another tab.
    // A dedicated worker's timer keeps time there, so it drives the heartbeat; the page timer is the fallback for
    // when the worker cannot start.
    let worker: Worker | null = null;
    let timer: number | null = null;
    let loopStopped = false;
    const stopLoop = () => {
      if (loopStopped) return;
      loopStopped = true;
      worker?.terminate();
      worker = null;
      if (timer !== null) window.clearInterval(timer);
      timer = null;
    };
    stopHeartbeatLoopRef.current = stopLoop;
    const startPageTimer = () => { if (timer === null) timer = window.setInterval(beat, PUBLISHER_HEARTBEAT_MS); };
    try {
      worker = new Worker("/publisher-heartbeat-worker.js");
      worker.onmessage = beat;
      worker.onerror = () => { worker?.terminate(); worker = null; startPageTimer(); };
      worker.postMessage(PUBLISHER_HEARTBEAT_MS);
    } catch {
      worker = null;
      startPageTimer();
    }
    // Background tabs throttle timers; renew as soon as the page is visible again.
    const onVisibility = () => { if (document.visibilityState === "visible") beat(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopLoop();
      stopHeartbeatLoopRef.current = () => undefined;
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [sessionId]);

  // Closing or reloading the tab ends the session (and the broadcast, if it is live) at once instead of after the
  // lease runs out. React cleanup does not run on unload, and sendBeacon is the request that survives it; it can
  // only POST, hence ?action=end. A page restored from the back/forward cache finds its session already ended.
  useEffect(() => {
    const onPageHide = () => {
      if (sessionClearedRef.current || heartbeatStoppedRef.current || typeof sessionId !== "string" || !sessionId.trim() || !publishingActiveRef.current || !sessionActivatedRef.current) return;
      sessionClearedRef.current = true;
      heartbeatStoppedRef.current = true;
      navigator.sendBeacon?.("/api/owner/publisher/session?action=end", JSON.stringify({ sessionId }));
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) handleSessionGone("publisher-page-restored", "This camera session ended when you left the page. Refresh this page to start a new camera session.");
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [handleSessionGone, sessionId]);

  const toggleMute = useCallback(() => {
    const tracks = streamRef.current?.getAudioTracks() ?? [];
    if (tracks.length === 0) return;
    const nextMuted = !muted;
    tracks.forEach((track) => { track.enabled = !nextMuted; });
    setMuted(nextMuted);
    log(nextMuted ? "microphone-muted" : "microphone-unmuted");
  }, [log, muted]);

  const flipCamera = useCallback(async () => {
    const current = streamRef.current;
    if (!current || !publishingActiveRef.current) return;
    const nextFacingMode: FacingMode = facingModeRef.current === "user" ? "environment" : "user";
    setMessage("Switching camera…");
    try {
      const replacement = await requestCameraStream(nextFacingMode, false);
      const nextVideoTrack = replacement.getVideoTracks()[0];
      if (!nextVideoTrack) throw new Error("The selected camera did not provide a video track.");
      const nextStream = new MediaStream([nextVideoTrack, ...current.getAudioTracks()]);

      for (const [viewerId, entry] of peersRef.current) {
        const sender = entry.peer.getSenders().find((item) => item.track?.kind === "video");
        if (!sender) continue;
        try {
          await sender.replaceTrack(nextVideoTrack);
          await tuneVideoSender(entry.peer, nextStream, (event, data) => log(event, { viewer: shortId(viewerId), ...data }));
        } catch (error) {
          log("camera-flip-peer-failed", { viewer: shortId(viewerId), error: error instanceof Error ? error.name : "unknown" });
        }
      }

      const oldVideoTrack = current.getVideoTracks()[0];
      streamRef.current = nextStream;
      facingModeRef.current = nextFacingMode;
      setFacingMode(nextFacingMode);
      if (videoRef.current) {
        videoRef.current.srcObject = nextStream;
        await videoRef.current.play().catch(() => undefined);
      }
      oldVideoTrack?.stop();
      await localRecording.continueWith(nextStream);
      log("camera-flipped", { facingMode: nextFacingMode });
      setMessage(nextFacingMode === "environment" ? "Rear camera active." : "Front camera active.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to switch camera.");
      log("camera-flip-failed", { error: error instanceof Error ? error.name : "unknown" });
    }
  }, [localRecording.continueWith, log]);

  const endBroadcast = useCallback(async () => {
    clearQuickCountdown();
    setQuickBusy(false);
    setQuickLive(false);
    setQuickMessage("");
    await localRecording.stop();
    stopPublishing();
    try {
      const response = await fetch("/api/owner/broadcast/end", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
      });
      if (!response.ok) {
        setMessage("Camera stopped, but the broadcast could not be ended. Check the Control Room.");
        return;
      }
      setBroadcastRefresh((value) => value + 1);
      setMessage("Broadcast ended. Your local camera recording is ready below if you made one.");
    } catch {
      setMessage("Camera stopped, but the broadcast could not be ended. Check the Control Room.");
    }
  }, [clearQuickCountdown, localRecording.stop, stopPublishing]);

  // One polling loop for the whole publishing session. It must not restart on the starting -> live status
  // change, or two loops briefly process the same signals and answer one offer with another peer.
  useEffect(() => {
    if (!signalingActive) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function pollSignals() {
      if (cancelled) return;
      const controller = new AbortController();
      const abortTimer = window.setTimeout(() => controller.abort(), 5_000);
      try {
        const cursor = signalCursorRef.current;
        const response = await fetch(
          `/api/live/signaling?channel=${encodeURIComponent(liveChannel)}&targetId=${encodeURIComponent(publisherIdRef.current)}&sessionId=${encodeURIComponent(sessionId)}&after=${cursor.after()}`,
          { credentials: "include", cache: "no-store", signal: controller.signal },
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
      } finally {
        window.clearTimeout(abortTimer);
        // Schedule only after this request and its signal handling have fully settled; never pile
        // up another poll behind a slow or stalled fetch.
        if (!cancelled) timer = setTimeout(() => void pollSignals(), 750);
      }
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
    if (typeof sessionId !== "string" || !sessionId.trim()) {
      setStatus("error");
      setMessage("No active publisher session is available. Refresh this page to create a new camera session.");
      return;
    }
    setStatus("starting");
    setMessage("Requesting camera and microphone...");
    sessionClearedRef.current = false;
    heartbeatStoppedRef.current = false;
    publishingActiveRef.current = true;
    facingModeRef.current = "user";
    setFacingMode("user");
    setMuted(false);

    try {
      const [stream, iceServers] = await Promise.all([requestCameraStream("user"), loadIceServers(sessionId)]);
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
      log("publisher-online");
      void activatePublisherSession().catch((error) => {
        stopPublishing();
        setStatus("error");
        setMessage(error instanceof Error ? error.message : "Camera activation PATCH failed.");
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

  const displayedViewerCount = hostFeed.viewerCount ?? viewerCount;
  const receivedGifts = hostFeed.totals.gifts || hostFeed.gifts.length;
  const receivedCoins = hostFeed.totals.coins || hostFeed.gifts.reduce((total, gift) => total + gift.coinsTotal, 0);
  const broadcastIsLive = broadcastLive || quickLive;
  const sendHostChat = useCallback(async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = hostComposer.trim();
    if (!body || hostChatBusy || !broadcastIsLive) return;
    setHostChatBusy(true);
    setHostChatMessage("");
    try {
      const response = await fetch("/api/live/chat", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      });
      if (!response.ok) throw new Error(`Chat message was not sent (${response.status}).`);
      setHostComposer("");
      setHostChatMessage("Message sent.");
    } catch (error) {
      setHostChatMessage(error instanceof Error ? error.message : "Chat message was not sent.");
    } finally {
      setHostChatBusy(false);
    }
  }, [broadcastIsLive, hostChatBusy, hostComposer]);

  return (
    <main className={`${streamerStyles.pov} ${publisherStyles.publisherRoot}`}>
      <div className="relative min-h-dvh overflow-hidden bg-black">
        <video
          ref={videoRef}
          className="absolute inset-0 h-full w-full object-cover"
          style={{
            filter: "saturate(1.18) contrast(1.04) brightness(1.02)",
            transform: facingMode === "user" ? "scaleX(-1)" : undefined,
          }}
          autoPlay
          muted
          playsInline
        />
        <div className={streamerStyles.videoShade} aria-hidden="true" />

        <header className={streamerStyles.topBar}>
          <div className={streamerStyles.statusGroup}>
            <span className={`${streamerStyles.liveBadge} ${broadcastIsLive ? "" : streamerStyles.offlineBadge}`}><i />{broadcastIsLive ? "LIVE" : status === "live" ? "CAMERA READY" : "OFFLINE"}</span>
            {status !== "idle" ? <span className="rounded-full bg-black/55 px-2.5 py-1 font-mono text-xs text-white/85">{formatElapsed(elapsedSeconds)}</span> : null}
            <div className={publisherStyles.quickControls} aria-label="Quick broadcast controls">
              <span className={`${publisherStyles.quickStatus} ${broadcastIsLive ? publisherStyles.quickStatusLive : publisherStyles.quickStatusOffline}`}>
                <span aria-hidden="true" />{broadcastIsLive ? "LIVE" : "OFFLINE"}
              </span>
              {quickCountdown !== null ? (
                <div className={publisherStyles.quickCountdown} aria-live="assertive">
                  <strong>{quickCountdown}</strong>
                  <button className={publisherStyles.quickCancel} type="button" onClick={cancelQuickGoLive} aria-label="Cancel Quick Go Live countdown"><X size={13} aria-hidden="true" /> Cancel</button>
                </div>
              ) : (
                <button className={publisherStyles.quickButton} type="button" onClick={beginQuickGoLive} disabled={quickBusy || broadcastIsLive} aria-label="Quick Go Live from the connected browser camera">
                  <Radio size={14} aria-hidden="true" />{quickBusy ? "Starting…" : "Quick Go Live"}
                </button>
              )}
              {quickMessage ? <span className={publisherStyles.quickMessage} role="status">{quickMessage}</span> : null}
            </div>
            <button className={streamerStyles.supportSummary} type="button" onClick={() => setGiftDrawerOpen((current) => !current)} aria-expanded={giftDrawerOpen} aria-controls="publisher-gift-drawer" aria-label={`${receivedGifts} gifts and ${receivedCoins} coins received. ${giftDrawerOpen ? "Close" : "Show"} gifts received.`}><Gift size={15} aria-hidden="true" /><span><b>CREATOR VIEW</b><strong>{receivedGifts.toLocaleString()} gifts · {receivedCoins.toLocaleString()} coins</strong></span></button>
          </div>
          <div className={streamerStyles.topActions}><Link href="/owner/control" target="_blank" rel="noopener" className={`${streamerStyles.exitButton} ${publisherStyles.controlRoomLink}`} aria-label="Control Room"><SlidersHorizontal size={18} aria-hidden="true" /><span>Control Room</span></Link></div>
        </header>

        {signalingActive ? <GiftAnimationLayer gifts={hostFeed.gifts} reactions={hostFeed.reactions} ready={hostFeed.available} /> : null}

        <div className={publisherStyles.publisherInfoRail}>
          <div className="rounded-xl border border-white/15 bg-black/60 px-3 py-2 backdrop-blur">
            <p className="font-ui text-[0.55rem] font-bold uppercase tracking-[0.14em] text-white/55">Viewers</p>
            <p className="mt-0.5 font-mono text-lg font-bold text-white">{displayedViewerCount}</p>
          </div>
          {quality ? (
            <div className="rounded-xl border border-white/15 bg-black/60 px-3 py-2 text-right backdrop-blur">
              <p className={`font-ui text-[0.55rem] font-bold uppercase tracking-[0.14em] ${quality.level === "good" ? "text-emerald-300" : quality.level === "fair" ? "text-amber-200" : "text-red-300"}`}>
                Connection {quality.level}
              </p>
              <p className="mt-1 font-mono text-[0.65rem] text-white/80">
                {quality.uploadKbps} kbps · {quality.fps ?? "–"} fps
              </p>
              <p className="font-mono text-[0.6rem] text-white/55">
                {quality.width ?? "–"}×{quality.height ?? "–"} · loss {quality.lossPercent ?? "–"}%
              </p>
              {quality.rttMs !== null ? <p className="font-mono text-[0.6rem] text-white/55">RTT {quality.rttMs} ms</p> : null}
            </div>
          ) : null}
        </div>

        <div className={publisherStyles.publisherCameraRail}>
          <button
            type="button"
            onClick={() => void flipCamera()}
            disabled={!streamRef.current || status !== "live"}
            aria-label="Flip camera"
            className="flex h-12 w-12 items-center justify-center rounded-full border border-white/25 bg-black/60 text-xl text-white backdrop-blur disabled:opacity-40"
          >
            ↻
          </button>
          <button
            type="button"
            onClick={toggleMute}
            disabled={!streamRef.current || status !== "live"}
            aria-label={muted ? "Unmute microphone" : "Mute microphone"}
            className={`flex h-12 w-12 items-center justify-center rounded-full border text-xs font-bold backdrop-blur disabled:opacity-40 ${muted ? "border-red-300/70 bg-red-500/50 text-white" : "border-white/25 bg-black/60 text-white"}`}
          >
            {muted ? "Unmute" : "Mute"}
          </button>
        </div>

        <section className={publisherStyles.publisherBottom}>
          <LiveChatOverlay
            className={publisherStyles.publisherChat}
            limit={12}
            lines={hostFeed.items.map((item) => ({ id: item.id, author: item.author, text: item.text, kind: item.kind }))}
            pinned={hostFeed.pinned ? { id: `chat-${hostFeed.pinned.id}`, author: hostFeed.pinned.author, text: hostFeed.pinned.body } : null}
            composer={{ value: hostComposer, onChange: setHostComposer, onSubmit: sendHostChat, placeholder: broadcastIsLive ? "Reply to your audience…" : "Chat is available when live…", label: "Streamer live chat message", disabled: !broadcastIsLive || hostChatBusy, sending: hostChatBusy }}
            notice={hostFeed.error || hostChatMessage ? <>
              {hostFeed.error ? <div className={publisherStyles.feedError} role="status">Live chat is behind: {hostFeed.error}</div> : null}
              {hostChatMessage ? <span className={publisherStyles.hostChatMessage} role="status">{hostChatMessage}</span> : null}
            </> : null}
          />

          {status === "idle" || status === "error" ? (
            <div className="rounded-xl border border-white/15 bg-black/70 p-4 backdrop-blur">
              <p aria-live="polite" className="font-body text-sm text-white/85">{message}</p>
              <button
                type="button"
                onClick={() => void startPublishing()}
                className="mt-3 min-h-11 rounded-full bg-brand-blue px-5 font-ui text-[0.68rem] font-bold uppercase tracking-[0.14em] text-black"
              >
                Start camera
              </button>
            </div>
          ) : null}

          {status === "starting" ? <p className="rounded-full bg-black/65 px-4 py-2 font-body text-sm text-amber-100">{message}</p> : null}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const stream = streamRef.current;
                if (stream) localRecording.start(stream);
              }}
              disabled={!streamRef.current || status !== "live" || localRecording.recording || !recordingSupported()}
              className="min-h-11 rounded-full border border-white/25 bg-black/60 px-4 font-ui text-[0.62rem] font-bold uppercase tracking-[0.12em] text-white backdrop-blur disabled:opacity-40"
            >
              {localRecording.recording ? "Recording…" : "Record"}
            </button>
            {localRecording.recording ? (
              <button
                type="button"
                onClick={() => void localRecording.stop()}
                className="min-h-11 rounded-full border border-amber-300/60 bg-amber-500/20 px-4 font-ui text-[0.62rem] font-bold uppercase tracking-[0.12em] text-amber-100"
              >
                Save recording
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void endBroadcast()}
              disabled={status === "idle"}
              className="min-h-11 rounded-full bg-red-500 px-4 font-ui text-[0.62rem] font-bold uppercase tracking-[0.12em] text-white shadow-lg disabled:opacity-40"
            >
              End broadcast
            </button>
            {status === "live" && !broadcastLive ? (
              <Link
                href="/owner/control"
                target="_blank"
                rel="noopener"
                className="inline-flex min-h-11 items-center rounded-full border border-white/25 bg-black/60 px-4 font-ui text-[0.62rem] font-bold uppercase tracking-[0.12em] text-white backdrop-blur"
              >
                Go live in Control Room
              </Link>
            ) : null}
          </div>

          {localRecording.error ? <p className="rounded-full bg-red-950/80 px-3 py-2 font-body text-xs text-red-200">{localRecording.error}</p> : null}
          {localRecording.files.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {localRecording.files.map((file) => (
                <a
                  key={file.url}
                  href={file.url}
                  download={file.name}
                  onClick={() => localRecording.markSaved(file.url)}
                  className="rounded-full border border-emerald-300/40 bg-emerald-500/15 px-3 py-2 font-ui text-[0.58rem] font-bold uppercase tracking-[0.1em] text-emerald-100"
                >
                  Download {file.name}
                </a>
              ))}
              <button type="button" onClick={localRecording.dismiss} className="rounded-full border border-white/20 px-3 py-2 font-ui text-[0.58rem] font-bold uppercase tracking-[0.1em] text-white/70">Dismiss files</button>
            </div>
          ) : null}
        </section>

        {giftDrawerOpen ? <LiveGiftDrawer id="publisher-gift-drawer" onClose={closeGiftDrawer} supporters={hostFeed.supporters} gifts={hostFeed.gifts} totals={{ coins: receivedCoins, gifts: receivedGifts }} /> : null}
      </div>
    </main>
  );
}
