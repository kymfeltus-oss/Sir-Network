"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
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
  PUBLISHER_LEASE_MS,
} from "@/lib/live/direct-camera";

type GuestPublisherState = "starting" | "publishing" | "reconnecting" | "unavailable";

type GuestPublisherProps = {
  sessionId: string;
  participantId: string;
  channel: string;
  stream: MediaStream;
};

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

function stateLabel(state: GuestPublisherState) {
  if (state === "publishing") return "Guest camera live";
  if (state === "reconnecting") return "Guest connection recovering…";
  if (state === "unavailable") return "Guest camera connection unavailable";
  return "Connecting guest camera…";
}

/**
 * Publishes one admitted guest stream to independent viewer peers on the guest's private media channel.
 * The host publisher and its channel are intentionally not shared with this component.
 */
export default function GuestPublisher({ sessionId, participantId, channel, stream }: GuestPublisherProps) {
  const publisherIdRef = useRef(createDirectCameraClientId("guest-publisher"));
  const peersRef = useRef<Map<string, ViewerPeer>>(new Map());
  const offerInFlightRef = useRef<Set<string>>(new Set());
  const signalCursorRef = useRef(createSignalCursor());
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(false);
  const [state, setState] = useState<GuestPublisherState>("starting");

  const reportState = useCallback((next: GuestPublisherState) => {
    if (!mountedRef.current) return;
    setState(next);
  }, []);

  const postSignal = useCallback((payload: DirectCameraSignal, targetId: string | null, keepalive = false) => {
    void fetch("/api/live/signaling", {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      keepalive,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channel, sessionId, senderId: publisherIdRef.current, targetId, payload }),
    }).catch(() => undefined);
  }, [channel, sessionId]);

  const logRef = useRef(createRtcLogger("publisher", () => publisherIdRef.current, (payload) => postSignal(payload, "sir-diagnostics")));
  useEffect(() => {
    logRef.current = createRtcLogger("publisher", () => publisherIdRef.current, (payload) => postSignal(payload, "sir-diagnostics"));
  }, [postSignal]);
  const log = useCallback((event: string, data?: Record<string, unknown>) => logRef.current(event, data), []);

  const updateStateFromPeers = useCallback(() => {
    const connected = Array.from(peersRef.current.values()).some((entry) => entry.connected);
    reportState(connected ? "publishing" : "reconnecting");
  }, [reportState]);

  const closePeer = useCallback((viewerId: string, reason: string) => {
    offerInFlightRef.current.delete(viewerId);
    const entry = peersRef.current.get(viewerId);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    entry.peer.close();
    peersRef.current.delete(viewerId);
    log("peer-closed", { viewer: shortId(viewerId), reason });
    updateStateFromPeers();
  }, [log, updateStateFromPeers]);

  const applyRemoteIce = useCallback(async (viewerId: string, entry: ViewerPeer, candidate: RTCIceCandidateInit) => {
    try {
      await entry.peer.addIceCandidate(candidate);
      log("remote-ice-applied", { viewer: shortId(viewerId), ...candidateInfo(candidate) });
    } catch (error) {
      log("remote-ice-failed", { viewer: shortId(viewerId), ...candidateInfo(candidate), error: error instanceof Error ? error.name : "unknown" });
    }
  }, [log]);

  const createOfferForViewer = useCallback(async (viewerId: string) => {
    const existing = peersRef.current.get(viewerId);
    if (existing && !["failed", "closed"].includes(existing.peer.connectionState)) {
      log("viewer-ready-duplicate", { viewer: shortId(viewerId), connectionState: existing.peer.connectionState });
      return;
    }
    if (offerInFlightRef.current.has(viewerId)) return;
    offerInFlightRef.current.add(viewerId);
    if (existing) closePeer(viewerId, "replaced-after-failure");

    try {
      const iceServers = await loadIceServers(sessionId);
      if (!mountedRef.current) return;
      log("ice-servers", { ...describeIceServers(iceServers) });
      const peer = createDirectCameraPeer(iceServers);
      const entry: ViewerPeer = { peer, offerId: createDirectCameraClientId("guest-offer"), pendingIce: [], connected: false, timer: null };
      peersRef.current.set(viewerId, entry);
      instrumentPeer(peer, (event, data) => log(event, { viewer: shortId(viewerId), ...data }));

      entry.timer = setTimeout(() => {
        if (peersRef.current.get(viewerId) === entry && !entry.connected) closePeer(viewerId, "connect-timeout");
      }, VIEWER_CONNECT_TIMEOUT_MS);

      stream.getTracks().forEach((track) => peer.addTrack(track, stream));
      peer.addEventListener("icecandidate", (event) => {
        if (peersRef.current.get(viewerId) !== entry || !event.candidate) return;
        log("local-ice", { viewer: shortId(viewerId), ...candidateInfo(event.candidate) });
        postSignal({
          type: "ice",
          targetId: viewerId,
          senderId: publisherIdRef.current,
          offerId: entry.offerId,
          candidate: event.candidate.toJSON(),
        }, viewerId);
      });
      peer.addEventListener("connectionstatechange", () => {
        if (peersRef.current.get(viewerId) !== entry) return;
        const connectionState = peer.connectionState;
        if (connectionState === "connected") {
          if (entry.timer) clearTimeout(entry.timer);
          entry.timer = null;
          entry.connected = true;
          reportState("publishing");
        } else if (connectionState === "disconnected") {
          entry.connected = false;
          reportState("reconnecting");
          if (entry.timer) clearTimeout(entry.timer);
          entry.timer = setTimeout(() => {
            if (peersRef.current.get(viewerId) === entry && peer.connectionState !== "connected") closePeer(viewerId, "disconnected-timeout");
          }, VIEWER_DISCONNECT_GRACE_MS);
        } else if (connectionState === "failed" || connectionState === "closed") {
          closePeer(viewerId, connectionState);
        }
      });

      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      log("offer-created", { viewer: shortId(viewerId), offerId: shortId(entry.offerId) });
      postSignal({
        type: "offer",
        viewerId,
        publisherId: publisherIdRef.current,
        offerId: entry.offerId,
        sdp: offer,
      }, viewerId);
      log("offer-sent", { viewer: shortId(viewerId) });
    } catch (error) {
      log("offer-failed", { viewer: shortId(viewerId), error: error instanceof Error ? error.name : "unknown" });
      closePeer(viewerId, "offer-failed");
      reportState("unavailable");
    } finally {
      offerInFlightRef.current.delete(viewerId);
    }
  }, [closePeer, log, postSignal, reportState, sessionId, stream]);

  const handleSignal = useCallback(async (signal: StoredCameraSignal) => {
    const payload = signal.payload;
    if (payload.type === "viewer-ready") {
      if (signal.created && signalCursorRef.current.latest() - signal.created > STALE_VIEWER_READY_MS) return;
      log("viewer-ready-received", { viewer: shortId(payload.viewerId) });
      void createOfferForViewer(payload.viewerId);
      return;
    }
    if (payload.type === "answer") {
      if (payload.publisherId !== publisherIdRef.current) return;
      const entry = peersRef.current.get(payload.viewerId);
      if (!entry || (payload.offerId && payload.offerId !== entry.offerId)) return;
      if (entry.peer.signalingState !== "have-local-offer") return;
      try {
        await entry.peer.setRemoteDescription(payload.sdp);
        log("answer-applied", { viewer: shortId(payload.viewerId), queuedIce: entry.pendingIce.length });
        for (const candidate of entry.pendingIce.splice(0)) await applyRemoteIce(payload.viewerId, entry, candidate);
      } catch (error) {
        log("answer-failed", { viewer: shortId(payload.viewerId), error: error instanceof Error ? error.name : "unknown" });
      }
      return;
    }
    if (payload.type === "ice") {
      if (payload.targetId !== publisherIdRef.current && payload.targetId !== "publisher") return;
      const entry = peersRef.current.get(payload.senderId);
      if (!entry || (payload.offerId && payload.offerId !== entry.offerId)) return;
      if (!entry.peer.remoteDescription) {
        entry.pendingIce.push(payload.candidate);
        log("remote-ice-queued", { viewer: shortId(payload.senderId), ...candidateInfo(payload.candidate) });
        return;
      }
      await applyRemoteIce(payload.senderId, entry, payload.candidate);
    }
  }, [applyRemoteIce, createOfferForViewer, log]);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;

    let lastAnswerAt = Date.now();
    const poll = async () => {
      if (cancelled) return;
      // By now the server has taken this guest off stage, and nobody has checked who may watch since.
      if (Date.now() - lastAnswerAt > PUBLISHER_LEASE_MS) for (const viewerId of [...peersRef.current.keys()]) closePeer(viewerId, "server-unreachable");
      try {
        const response = await fetch(`/api/live/signaling?channel=${encodeURIComponent(channel)}&targetId=${encodeURIComponent(publisherIdRef.current)}&sessionId=${encodeURIComponent(sessionId)}&after=${signalCursorRef.current.after()}`, { cache: "no-store" });
        if (!response.ok) throw new Error(`Guest signaling returned ${response.status}`);
        const body = await response.json() as { signals?: StoredCameraSignal[]; revokedViewerIds?: string[]; openViewerIds?: string[] };
        lastAnswerAt = Date.now();
        for (const viewerId of body.revokedViewerIds ?? []) closePeer(viewerId, "society-access-revoked");
        if (body.openViewerIds) for (const viewerId of [...peersRef.current.keys()]) if (!body.openViewerIds.includes(viewerId)) closePeer(viewerId, "not-allowed-by-server");
        for (const signal of body.signals ?? []) {
          if (cancelled || !signalCursorRef.current.accept(signal)) continue;
          await handleSignal(signal);
        }
      } catch (error) {
        if (!cancelled) {
          log("signal-poll-failed", { error: error instanceof Error ? error.name : "unknown" });
          reportState("reconnecting");
        }
      }
      if (!cancelled) pollTimer = setTimeout(() => void poll(), 1000);
    };

    const start = async () => {
      reportState("starting");
      const response = await fetch("/api/live/guest", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "connected", participantId, clientId: publisherIdRef.current }),
      }).catch(() => null);
      if (!response?.ok || cancelled) {
        reportState("unavailable");
        return;
      }
      postSignal({ type: "publisher-online", publisherId: publisherIdRef.current }, null);
      reportState("reconnecting");
      void poll();
    };
    void start();

    return () => {
      cancelled = true;
      mountedRef.current = false;
      if (pollTimer) clearTimeout(pollTimer);
      postSignal({ type: "publisher-offline", publisherId: publisherIdRef.current }, null, true);
      peersRef.current.forEach((entry) => {
        if (entry.timer) clearTimeout(entry.timer);
        entry.peer.close();
      });
      peersRef.current.clear();
      offerInFlightRef.current.clear();
    };
  }, [channel, closePeer, handleSignal, participantId, postSignal, reportState, sessionId]);

  return <p className="mt-3 font-body text-xs text-white/50" role="status">{stateLabel(state)}</p>;
}

