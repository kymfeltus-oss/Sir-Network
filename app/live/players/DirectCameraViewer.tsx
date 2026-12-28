"use client";

import { VolumeX } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { DIAGNOSTICS_TARGET, VIEWER_KEY_HEADER, candidateInfo, createDirectCameraClientId, createDirectCameraPeer, createRtcLogger, createSignalCursor, describeIceServers, instrumentPeer, loadIceServers, shortId, viewerPageKey, type DirectCameraSignal, type StoredCameraSignal } from "@/lib/live/direct-camera";
import styles from "./players.module.css";
import type { PlayerHealth } from "./playerHealth";
import { useFitStage } from "./useFitStage";

/* Moved from app/live/LiveRoom.tsx (tonight's split: Claude B owns app/live/players/**).
   `children` render inside the player frame, on top of the video (the live-room overlay).
   `framed` (default on, since this player only shows while live): on phones the branded frame fills the screen. */
type ViewerPhase = "connecting" | "negotiating" | "connected" | "reconnecting" | "unavailable";
const VIEWER_PHASE_TEXT: Record<ViewerPhase, string> = {
  connecting: "Connecting camera…",
  negotiating: "Negotiating connection…",
  connected: "Camera feed connected.",
  reconnecting: "Reconnecting…",
  unavailable: "Camera unavailable. Retrying…",
};
const VIEWER_PHASE_HEALTH: Record<ViewerPhase, PlayerHealth> = {
  connecting: "connecting",
  negotiating: "connecting",
  connected: "playing",
  reconnecting: "reconnecting",
  unavailable: "reconnecting",
};
/* Same grace as the camera page: a dropped ("disconnected") connection often recovers on its own, so wait before rebuilding it. */
const VIEWER_DISCONNECT_GRACE_MS = 15_000;
/* At most one early live-status recheck per window while the signaling channel refuses this viewer. */
const CHANNEL_RECHECK_MS = 10_000;
/* Signal checks once the video plays. A guest's are rarer: every guest adds them for every viewer, and the page itself
   already notices when a guest leaves. Both cameras drop a viewer that is silent for 10 seconds
   (LIVE_SIGNAL_PEER_TTL_MS), so either interval must leave room for a check that fails. */
const CONNECTED_POLL_MS = 3_000;
const GUEST_CONNECTED_POLL_MS = 4_000;
type QueuedIce = { candidate: RTCIceCandidateInit; offerId?: string };
type CameraAttempt = { number: number; peer: RTCPeerConnection; viewerId: string; publisherId: string | null; offerId: string | null; pendingIce: QueuedIce[]; localIce: RTCIceCandidateInit[]; gotTrack: boolean; fallbackStream: MediaStream | null };

/* Watches the owner's camera over WebRTC. One peer connection per attempt, created inside this effect only, so
   status polling and re-renders never rebuild it. "Camera feed connected" is shown only once the peer is
   connected, a remote track has arrived and the video element is actually playing frames.
   `soundOn` / `onSoundOn` share one sound choice between the players on a stage. A `guest` player leaves the unmute pill
   to the host's, unless the browser refuses to start this one with sound. */
export default function DirectCameraViewer({ channel, onChannelUnavailable, onHealthChange, framed = true, immersive = false, soundOn = false, onSoundOn, guest = false, children }: { channel: string; onChannelUnavailable?: () => void; onHealthChange?: (health: PlayerHealth) => void; framed?: boolean; immersive?: boolean; soundOn?: boolean; onSoundOn?: () => void; guest?: boolean; children?: ReactNode }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  useFitStage(stageRef, framed);
  const [phase, setPhase] = useState<ViewerPhase>("connecting");
  // Starts muted so autoplay is allowed; the pill turns the host's microphone audio on.
  const [audio, setAudio] = useState(soundOn);
  useEffect(() => {
    if (!soundOn) return;
    setAudio(true);
    const video = videoRef.current;
    if (!video?.srcObject) return;
    video.muted = false;
    void video.play().catch((error) => { if (error instanceof Error && error.name === "NotAllowedError") { video.muted = true; setAudio(false); void video.play().catch(() => undefined); } });
  }, [soundOn]);
  // Kept in a ref so a new callback never re-runs the connection effect below (that would rebuild the peer).
  const onChannelUnavailableRef = useRef(onChannelUnavailable);
  useEffect(() => { onChannelUnavailableRef.current = onChannelUnavailable; }, [onChannelUnavailable]);
  const onHealthChangeRef = useRef(onHealthChange);
  useEffect(() => { onHealthChangeRef.current = onHealthChange; }, [onHealthChange]);
  const health = VIEWER_PHASE_HEALTH[phase];
  useEffect(() => { onHealthChangeRef.current?.(health); }, [health]);
  useEffect(() => {
    let cancelled = false;
    let lastChannelRecheck = 0;
    let attempt: CameraAttempt | null = null;
    let attempts = 0;
    let failures = 0;
    let mediaConnected = false;
    let lastPollStatus: number | null = null;
    let retryTimer: number | undefined;
    let pollTimer: number | undefined;
    const cursor = createSignalCursor();
    const video = videoRef.current;
    const post = async (senderId: string, payload: DirectCameraSignal, targetId: string | null) => {
      const response = await fetch("/api/live/signaling", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json", [VIEWER_KEY_HEADER]: viewerPageKey() }, body: JSON.stringify({ channel, senderId, targetId, payload }) });
      return response.ok;
    };
    const log = createRtcLogger("viewer", () => attempt?.viewerId ?? "viewer-pending", (payload) => { void post(attempt?.viewerId ?? "viewer-pending", payload, DIAGNOSTICS_TARGET).catch(() => false); }, 200);
    const show = (next: ViewerPhase) => { if (!cancelled) setPhase(next); };
    const clearRetry = () => { if (retryTimer !== undefined) { window.clearTimeout(retryTimer); retryTimer = undefined; } };
    const scheduleRetry = (delay: number, reason: string) => {
      clearRetry();
      retryTimer = window.setTimeout(() => {
        retryTimer = undefined;
        if (cancelled) return;
        failures += 1;
        log("retry", { reason, attempt: attempts, failures });
        void connect();
      }, delay);
    };
    // Promotes to "connected" only with real media: peer up + remote track + video playing with dimensions.
    const evaluate = (reason: string) => {
      const current = attempt;
      if (!current || cancelled || mediaConnected) return;
      const connectionState = current.peer.connectionState;
      const iceState = current.peer.iceConnectionState;
      const peerUp = connectionState === "connected" || iceState === "connected" || iceState === "completed";
      const element = videoRef.current;
      const playing = Boolean(element && element.srcObject && element.readyState >= 2 && element.videoWidth > 0 && !element.paused);
      if (peerUp && current.gotTrack && playing) {
        mediaConnected = true;
        failures = 0;
        clearRetry();
        show("connected");
        log("media-connected", { reason, attempt: current.number, width: element?.videoWidth, height: element?.videoHeight });
      }
    };
    const onVideoEvent = (event: Event) => { log(`video-${event.type}`, { attempt: attempt?.number }); evaluate(`video-${event.type}`); };
    const videoEvents = ["loadeddata", "playing", "resize"] as const;
    videoEvents.forEach((name) => video?.addEventListener(name, onVideoEvent));
    const sendIce = async (current: CameraAttempt, candidate: RTCIceCandidateInit) => {
      if (!current.publisherId) { current.localIce.push(candidate); return; }
      const ok = await post(current.viewerId, { type: "ice", targetId: current.publisherId, senderId: current.viewerId, offerId: current.offerId ?? undefined, candidate }, current.publisherId).catch(() => false);
      if (!ok) log("local-ice-send-failed", { attempt: current.number, ...candidateInfo(candidate) });
    };
    const applyIce = async (current: CameraAttempt, candidate: RTCIceCandidateInit) => {
      try { await current.peer.addIceCandidate(candidate); log("remote-ice-applied", { attempt: current.number, ...candidateInfo(candidate) }); }
      catch (error) { log("remote-ice-failed", { attempt: current.number, ...candidateInfo(candidate), error: error instanceof Error ? error.name : "unknown" }); }
    };
    const connect = async () => {
      clearRetry();
      attempt?.peer.close();
      attempt = null;
      mediaConnected = false;
      const iceServers = await loadIceServers();
      if (cancelled) return;
      attempts += 1;
      const current: CameraAttempt = { number: attempts, peer: createDirectCameraPeer(iceServers), viewerId: createDirectCameraClientId("viewer"), publisherId: null, offerId: null, pendingIce: [], localIce: [], gotTrack: false, fallbackStream: null };
      attempt = current;
      const { peer, viewerId } = current;
      if (current.number === 1) log("ice-servers", describeIceServers(iceServers));
      instrumentPeer(peer, (event, data) => { if (attempt === current) log(event, { attempt: current.number, ...data }); });
      peer.addEventListener("track", (event) => {
        if (attempt !== current) return;
        current.gotTrack = true;
        let stream = event.streams[0] ?? null;
        if (!stream) { current.fallbackStream ??= new MediaStream(); current.fallbackStream.addTrack(event.track); stream = current.fallbackStream; }
        log("remote-track", { attempt: current.number, kind: event.track.kind, muted: event.track.muted, withStream: Boolean(event.streams[0]) });
        for (const name of ["mute", "unmute", "ended"] as const) event.track.addEventListener(name, () => { if (attempt === current) log(`remote-track-${name}`, { kind: event.track.kind }); });
        const element = videoRef.current;
        if (element && element.srcObject !== stream) { element.srcObject = stream; log("remote-stream-attached", { attempt: current.number }); }
        void element?.play().catch((error) => {
          log("video-play-blocked", { error: error instanceof Error ? error.name : "unknown" });
          // A browser that will not start sound without a tap: play it muted and show the pill.
          if (cancelled || element.muted || !(error instanceof Error) || error.name !== "NotAllowedError") return;
          element.muted = true;
          setAudio(false);
          void element.play().catch(() => undefined);
        });
        evaluate("track");
      });
      peer.addEventListener("icecandidate", (event) => {
        if (attempt !== current) return;
        if (!event.candidate) { log("local-ice-complete", { attempt: current.number }); return; }
        log("local-ice", { attempt: current.number, ...candidateInfo(event.candidate) });
        void sendIce(current, event.candidate.toJSON());
      });
      const onState = () => {
        if (cancelled || attempt !== current) return;
        const connectionState = peer.connectionState;
        const iceState = peer.iceConnectionState;
        if (connectionState === "connected" || iceState === "connected" || iceState === "completed") { clearRetry(); evaluate("peer-connected"); if (!mediaConnected) { show("negotiating"); scheduleRetry(25000, "connected-without-media"); } }
        else if (connectionState === "failed" || iceState === "failed") { mediaConnected = false; show(failures >= 2 ? "unavailable" : "reconnecting"); scheduleRetry(Math.min(2000 * (failures + 1), 10000), "peer-failed"); }
        else if (connectionState === "disconnected" || iceState === "disconnected") { mediaConnected = false; show("reconnecting"); scheduleRetry(VIEWER_DISCONNECT_GRACE_MS, "peer-disconnected"); }
      };
      peer.addEventListener("connectionstatechange", onState);
      peer.addEventListener("iceconnectionstatechange", onState);
      show(current.number > 1 ? (failures >= 3 ? "unavailable" : "reconnecting") : "connecting");
      const ok = await post(viewerId, { type: "viewer-ready", viewerId }, null).catch(() => false);
      log("viewer-ready-sent", { attempt: current.number, ok });
      if (attempt === current && !mediaConnected) scheduleRetry(Math.min(25000 + failures * 5000, 45000), "no-media-timeout");
    };
    const handleSignal = async (current: CameraAttempt, signal: StoredCameraSignal) => {
      const payload = signal.payload;
      if (payload.type === "offer") {
        if (payload.viewerId !== current.viewerId) return;
        if (current.peer.remoteDescription) { log("offer-ignored", { attempt: current.number, reason: "already-answered" }); return; }
        current.publisherId = payload.publisherId || signal.senderId;
        current.offerId = payload.offerId ?? null;
        show("negotiating");
        log("offer-received", { attempt: current.number, publisher: shortId(current.publisherId), offerId: shortId(current.offerId) });
        try {
          await current.peer.setRemoteDescription(payload.sdp);
          const queued = current.pendingIce.splice(0).filter((item) => !item.offerId || !current.offerId || item.offerId === current.offerId);
          log("remote-description-set", { attempt: current.number, queuedIce: queued.length });
          for (const item of queued) await applyIce(current, item.candidate);
          const answer = await current.peer.createAnswer();
          await current.peer.setLocalDescription(answer);
          const ok = await post(current.viewerId, { type: "answer", viewerId: current.viewerId, publisherId: current.publisherId, offerId: current.offerId ?? undefined, sdp: answer }, signal.senderId).catch(() => false);
          log("answer-sent", { attempt: current.number, ok });
          for (const candidate of current.localIce.splice(0)) await sendIce(current, candidate);
        } catch (error) {
          log("offer-handling-failed", { attempt: current.number, error: error instanceof Error ? error.name : "unknown" });
          scheduleRetry(2000, "offer-failed");
        }
      } else if (payload.type === "ice") {
        if (payload.targetId !== current.viewerId) return;
        if (payload.offerId && current.offerId && payload.offerId !== current.offerId) { log("remote-ice-ignored", { attempt: current.number, reason: "different-offer" }); return; }
        if (!current.peer.remoteDescription) { current.pendingIce.push({ candidate: payload.candidate, offerId: payload.offerId }); log("remote-ice-queued", { attempt: current.number, ...candidateInfo(payload.candidate) }); return; }
        await applyIce(current, payload.candidate);
      } else if (payload.type === "publisher-offline") {
        if (current.publisherId && payload.publisherId !== current.publisherId) return;
        log("publisher-offline", { attempt: current.number });
        mediaConnected = false;
        show("unavailable");
      } else if (payload.type === "publisher-online") {
        if (current.publisherId && payload.publisherId !== current.publisherId) { log("publisher-restarted", { attempt: current.number }); void connect(); }
      }
    };
    const poll = async () => {
      if (cancelled) return;
      const current = attempt;
      if (current) {
        try {
          const response = await fetch(`/api/live/signaling?channel=${encodeURIComponent(channel)}&targetId=${encodeURIComponent(current.viewerId)}&after=${cursor.after()}`, { headers: { [VIEWER_KEY_HEADER]: viewerPageKey() }, cache: "no-store" });
          if (response.status !== lastPollStatus) { lastPollStatus = response.status; log("signal-poll-status", { status: response.status }); }
          // 403: the server no longer accepts this camera channel (broadcast ended or camera stopped). Ask the page to
          // recheck live status now rather than at its next 30-second refresh; if it is still live, nothing changes.
          if (response.status === 403 && Date.now() - lastChannelRecheck > CHANNEL_RECHECK_MS) { lastChannelRecheck = Date.now(); log("channel-unavailable"); onChannelUnavailableRef.current?.(); }
          if (response.ok) {
            const body = await response.json() as { signals?: StoredCameraSignal[] };
            const fresh = (body.signals ?? []).filter((signal) => cursor.accept(signal));
            for (const signal of fresh) {
              if (cancelled || attempt !== current) break;
              await handleSignal(current, signal);
            }
          }
        } catch {
          if (lastPollStatus !== -1) { lastPollStatus = -1; log("signal-poll-error"); }
          if (!cancelled && !mediaConnected) show("reconnecting");
        }
      }
      if (!cancelled) pollTimer = window.setTimeout(() => void poll(), mediaConnected ? (guest ? GUEST_CONNECTED_POLL_MS : CONNECTED_POLL_MS) : 1000);
    };
    void connect();
    void poll();
    return () => {
      cancelled = true;
      clearRetry();
      if (pollTimer !== undefined) window.clearTimeout(pollTimer);
      videoEvents.forEach((name) => video?.removeEventListener(name, onVideoEvent));
      attempt?.peer.close();
      attempt = null;
      if (video) video.srcObject = null;
    };
  }, [channel, guest]);
  return <div ref={stageRef} className={`${styles.stage} ${framed ? styles.framed : ""} ${immersive ? styles.immersive : ""}`}><video ref={videoRef} className={`${styles.video} ${immersive ? styles.immersiveVideo : ""}`} autoPlay muted={!audio} playsInline />{health !== "playing" ? <div className={styles.note} role="status">{VIEWER_PHASE_TEXT[phase]}</div> : null}{!audio && (!guest || soundOn) ? <button className={styles.unmuteButton} type="button" onClick={() => { setAudio(true); if (videoRef.current) { videoRef.current.muted = false; void videoRef.current.play().catch(() => undefined); } onSoundOn?.(); }} aria-label="Turn live audio on"><VolumeX size={15} aria-hidden="true" /><span className={styles.unmuteLong}>Tap to unmute</span><span className={styles.unmuteShort}>Unmute</span></button> : null}{children}</div>;
}
