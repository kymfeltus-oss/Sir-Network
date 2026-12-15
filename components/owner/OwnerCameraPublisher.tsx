"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  createDirectCameraClientId,
  createDirectCameraPeer,
  type DirectCameraSignal,
} from "@/lib/live/direct-camera";
import OwnerProductionSideMenu from "@/components/owner/OwnerProductionSideMenu";

type OwnerCameraPublisherProps = {
  liveChannel: string;
  browserChannel: string;
  sessionId: string;
};

type PublisherStatus = "idle" | "starting" | "live" | "error";

export default function OwnerCameraPublisher({
  liveChannel,
  browserChannel,
  sessionId,
}: OwnerCameraPublisherProps) {
  const publisherIdRef = useRef(createDirectCameraClientId("owner-publisher"));
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const offerInFlightRef = useRef<Set<string>>(new Set());
  const browserChannelRef = useRef<BroadcastChannel | null>(null);
  const signalCursorRef = useRef(0);
  const sessionClearedRef = useRef(false);
  const sessionActivationRef = useRef<Promise<void> | null>(null);
  const sessionActivatedRef = useRef(false);
  const unmountCleanupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(false);
  const publishingActiveRef = useRef(false);
  const [status, setStatus] = useState<PublisherStatus>("idle");
  const [message, setMessage] = useState("Ready to publish from owner camera.");
  const [viewerCount, setViewerCount] = useState(0);

  const sendSignal = useCallback((payload: DirectCameraSignal) => {
    void fetch("/api/live/signaling", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        channel: liveChannel,
        sessionId,
        senderId: publisherIdRef.current,
        targetId: "targetId" in payload ? payload.targetId : "viewerId" in payload ? payload.viewerId : null,
        payload,
      }),
    }).catch(() => undefined);
    browserChannelRef.current?.postMessage(payload);
  }, [liveChannel, sessionId]);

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

  const closePeer = useCallback((viewerId: string) => {
    offerInFlightRef.current.delete(viewerId);
    const peer = peersRef.current.get(viewerId);
    if (peer) peer.close();
    peersRef.current.delete(viewerId);
    setViewerCount(peersRef.current.size);
  }, []);

  const createOfferForViewer = useCallback(
    async (viewerId: string) => {
      const stream = streamRef.current;
      if (!stream) return;

      if (offerInFlightRef.current.has(viewerId)) return;

      offerInFlightRef.current.add(viewerId);
      closePeer(viewerId);

      const peer = createDirectCameraPeer();
      peersRef.current.set(viewerId, peer);
      setViewerCount(peersRef.current.size);

      try {
        stream.getTracks().forEach((track) => peer.addTrack(track, stream));
        peer.onicecandidate = (event) => {
          if (!event.candidate) return;
          sendSignal({
            type: "ice",
            targetId: viewerId,
            senderId: publisherIdRef.current,
            candidate: event.candidate.toJSON(),
          });
        };
        peer.onconnectionstatechange = () => {
          if (["closed", "disconnected", "failed"].includes(peer.connectionState)) {
            closePeer(viewerId);
          }
        };

        const offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        sendSignal({
          type: "offer",
          viewerId,
          publisherId: publisherIdRef.current,
          sdp: offer,
        });
      } catch (error) {
        console.error("[owner-camera] offer failed:", error);
        closePeer(viewerId);
      } finally {
        offerInFlightRef.current.delete(viewerId);
      }
    },
    [closePeer, sendSignal],
  );

  const handleSignal = useCallback(
    async (payload: DirectCameraSignal) => {
      if (payload.type === "viewer-ready") {
        void createOfferForViewer(payload.viewerId);
        return;
      }

      if (payload.type === "answer" && payload.publisherId === publisherIdRef.current) {
        const peer = peersRef.current.get(payload.viewerId);
        if (!peer || peer.signalingState !== "have-local-offer") return;
        try {
          await peer.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        } catch (error) {
          console.error("[owner-camera] answer failed:", error);
        }
        return;
      }

      if (payload.type === "ice" && payload.targetId === publisherIdRef.current) {
        const peer = peersRef.current.get(payload.senderId);
        if (!peer || peer.signalingState === "closed") return;
        try {
          await peer.addIceCandidate(payload.candidate);
        } catch (error) {
          console.warn("[owner-camera] ICE failed:", error);
        }
      }
    },
    [createOfferForViewer],
  );

  const stopPublishing = useCallback(() => {
    if (unmountCleanupTimerRef.current) {
      clearTimeout(unmountCleanupTimerRef.current);
      unmountCleanupTimerRef.current = null;
    }
    publishingActiveRef.current = false;
    sessionActivatedRef.current = false;
    sendSignal({ type: "publisher-offline", publisherId: publisherIdRef.current });
    peersRef.current.forEach((peer) => peer.close());
    peersRef.current.clear();
    setViewerCount(0);
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    browserChannelRef.current?.close();
    browserChannelRef.current = null;
    void clearSessionOnServer();
    if (mountedRef.current) {
      setStatus("idle");
      setMessage("Owner camera stopped.");
    }
  }, [clearSessionOnServer, sendSignal]);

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
  }, [sessionId]);

  useEffect(() => {
    if (status !== "starting" && status !== "live") return;
    let cancelled = false;

    async function pollSignals() {
      if (cancelled) return;
      try {
        const response = await fetch(
          `/api/live/signaling?channel=${encodeURIComponent(liveChannel)}&targetId=${encodeURIComponent(publisherIdRef.current)}&sessionId=${encodeURIComponent(sessionId)}&after=${signalCursorRef.current}`,
          { credentials: "include", cache: "no-store" },
        );
        if (response.ok) {
          const data = (await response.json()) as { signals?: Array<{ created: number; payload: DirectCameraSignal }> };
          for (const signal of data.signals ?? []) {
            signalCursorRef.current = Math.max(signalCursorRef.current, signal.created);
            await handleSignal(signal.payload);
          }
        }
      } catch {
        // A transient signaling read failure must not tear down an already-local camera preview.
      }
      if (!cancelled) window.setTimeout(() => void pollSignals(), 750);
    }

    void pollSignals();
    return () => {
      cancelled = true;
    };
  }, [handleSignal, liveChannel, sessionId, status]);

  const startPublishing = useCallback(async () => {
    if (publishingActiveRef.current) return;
    setStatus("starting");
    setMessage("Requesting camera and microphone...");
    sessionClearedRef.current = false;
    publishingActiveRef.current = true;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user" },
        audio: true,
      });
      if (!publishingActiveRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;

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
      stopPublishing();
      setStatus("error");
      setMessage(error instanceof Error ? error.message : "Unable to open camera.");
    }
  }, [activatePublisherSession, browserChannel, clearSessionOnServer, handleSignal, liveChannel, sendSignal, sessionId, stopPublishing]);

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
      <div className="mx-auto grid min-h-dvh w-full max-w-[112rem] gap-3 p-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] xl:grid-cols-[12rem_minmax(0,1fr)] [&_a]:min-h-11 [&_button]:min-h-11">
        <OwnerProductionSideMenu active="camera" />
        <div className="flex min-w-0 flex-col">
        <header className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div>
            <p className="font-ui text-[0.62rem] font-bold uppercase tracking-[0.22em] text-brand-blue">
              Owner Camera
            </p>
            <h1 className="font-headline text-xl uppercase tracking-[0.08em]">Browser Publisher</h1>
          </div>
          <Link
            href="/owner/control"
            className="inline-flex items-center font-ui text-[0.62rem] font-bold uppercase tracking-[0.14em] text-white/60"
          >
            Control Room
          </Link>
        </header>

        <section className="flex flex-1 flex-col gap-4 p-4">
            <div className="relative aspect-video min-h-[18rem] overflow-hidden rounded-lg border border-white/10 bg-black sm:min-h-[55dvh]">
            <video
              ref={videoRef}
              className="h-full min-h-full w-full object-contain"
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
                Camera is connected. Go to Control Room and click “Go Live (Camera)”.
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
      </div>
    </main>
  );
}
