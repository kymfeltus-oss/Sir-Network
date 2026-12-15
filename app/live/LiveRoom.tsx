"use client";

import Hls from "hls.js";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { DIAGNOSTICS_TARGET, candidateInfo, createDirectCameraClientId, createDirectCameraPeer, createRtcLogger, createSignalCursor, describeIceServers, instrumentPeer, loadIceServers, shortId, type DirectCameraSignal, type StoredCameraSignal } from "@/lib/live/direct-camera";
import { canProduce, useSirSession } from "../_sir/session";
import { SiteFooter, SiteHeader, SiteNav } from "../_sir/SiteShell";
import styles from "./LiveRoom.module.css";

type LiveState = { isLive?: boolean; active?: boolean; status?: string; state?: string; source?: string; publishMode?: string; playbackStatus?: string; title?: string; headliner?: string; updatedAt?: string };

function errorText(response: Response, message: string) { return response.json().catch(() => ({})).then((body: { error?: string }) => body.error || `${message} (${response.status}).`); }

type ViewerPhase = "connecting" | "negotiating" | "connected" | "reconnecting" | "unavailable";
const VIEWER_PHASE_TEXT: Record<ViewerPhase, string> = {
  connecting: "Connecting camera…",
  negotiating: "Negotiating connection…",
  connected: "Camera feed connected.",
  reconnecting: "Reconnecting…",
  unavailable: "Camera unavailable. Retrying…",
};
/* Same grace as the camera page: a dropped ("disconnected") connection often recovers on its own, so wait before rebuilding it. */
const VIEWER_DISCONNECT_GRACE_MS = 15_000;
/* At most one early live-status recheck per window while the signaling channel refuses this viewer. */
const CHANNEL_RECHECK_MS = 10_000;
type QueuedIce = { candidate: RTCIceCandidateInit; offerId?: string };
type CameraAttempt = { number: number; peer: RTCPeerConnection; viewerId: string; publisherId: string | null; offerId: string | null; pendingIce: QueuedIce[]; localIce: RTCIceCandidateInit[]; gotTrack: boolean; fallbackStream: MediaStream | null };

/* Watches the owner's camera over WebRTC. One peer connection per attempt, created inside this effect only, so
   status polling and re-renders never rebuild it. "Camera feed connected" is shown only once the peer is
   connected, a remote track has arrived and the video element is actually playing frames. */
function DirectCameraViewer({ channel, onChannelUnavailable }: { channel: string; onChannelUnavailable?: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [phase, setPhase] = useState<ViewerPhase>("connecting");
  // Kept in a ref so a new callback never re-runs the connection effect below (that would rebuild the peer).
  const onChannelUnavailableRef = useRef(onChannelUnavailable);
  useEffect(() => { onChannelUnavailableRef.current = onChannelUnavailable; }, [onChannelUnavailable]);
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
      const response = await fetch("/api/live/signaling", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ channel, senderId, targetId, payload }) });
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
        void element?.play().catch((error) => log("video-play-blocked", { error: error instanceof Error ? error.name : "unknown" }));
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
          const response = await fetch(`/api/live/signaling?channel=${encodeURIComponent(channel)}&targetId=${encodeURIComponent(current.viewerId)}&after=${cursor.after()}`, { cache: "no-store" });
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
      if (!cancelled) pollTimer = window.setTimeout(() => void poll(), mediaConnected ? 3000 : 1000);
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
  }, [channel]);
  return <div className={styles.playerShell}><video ref={videoRef} className={styles.cameraVideo} autoPlay muted playsInline controls /><div className={styles.stageNote} role="status">{VIEWER_PHASE_TEXT[phase]}</div></div>;
}

function HlsViewer({ url }: { url: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [message, setMessage] = useState("Loading live video…");
  const [audio, setAudio] = useState(false);
  useEffect(() => {
    const video = videoRef.current; if (!video) return;
    let hls: Hls | null = null; let cancelled = false;
    const start = async () => {
      if (video.canPlayType("application/vnd.apple.mpegurl")) { video.src = url; video.addEventListener("loadedmetadata", () => { if (!cancelled) { setMessage("Live video ready."); void video.play().catch(() => undefined); } }, { once: true }); return; }
      if (!Hls.isSupported()) { setMessage("This browser cannot play HLS live video."); return; }
      hls = new Hls({ enableWorker: true, lowLatencyMode: true, backBufferLength: 30 });
      hls.on(Hls.Events.MANIFEST_PARSED, () => { if (!cancelled) { setMessage("Live video ready."); void video.play().catch(() => undefined); } });
      hls.on(Hls.Events.ERROR, (_event, data) => { if (!cancelled && data.fatal) setMessage("Live video is temporarily unavailable. Waiting for the next live-state update…"); });
      hls.loadSource(url); hls.attachMedia(video);
    };
    void start();
    return () => { cancelled = true; hls?.destroy(); video.pause(); video.removeAttribute("src"); video.load(); };
  }, [url]);
  return <div className={styles.playerShell}><video ref={videoRef} className={styles.video} autoPlay muted={!audio} playsInline controls preload="none" /><div className={styles.stageNote} role="status">{message}</div>{!audio ? <button className={styles.audioButton} type="button" onClick={() => { setAudio(true); if (videoRef.current) { videoRef.current.muted = false; void videoRef.current.play().catch(() => undefined); } }}>Enable audio</button> : null}</div>;
}

function Chat({ live }: { live: boolean }) {
  const [messages, setMessages] = useState<{ id: number; author: string; body: string }[]>([]); const [body, setBody] = useState(""); const [error, setError] = useState("");
  const load = useCallback(async () => { if (!live) return; const response = await fetch("/api/live/chat", { cache: "no-store" }); if (response.ok) { const data = await response.json() as { messages?: { id: number; author: string; body: string }[] }; setMessages(data.messages ?? []); } }, [live]);
  useEffect(() => { void load(); if (!live) return; const id = window.setInterval(() => void load(), 5000); return () => window.clearInterval(id); }, [load, live]);
  const submit = async (event: React.FormEvent) => { event.preventDefault(); setError(""); if (!body.trim()) return; const response = await fetch("/api/live/chat", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body }) }); if (!response.ok) { setError(await errorText(response, "Chat unavailable")); return; } setBody(""); void load(); };
  return <section className={`${styles.panel} ${styles.chat}`}><div className={styles.chatHead}><div><span className={styles.eyebrow}>SIR. NETWORK LIVE / CHAT</span><h2>Live conversation</h2></div><span className={styles.chatState}>{live ? "OPEN" : "CLOSED"}</span></div><div className={styles.chatList} role="log" aria-live="polite">{messages.length ? messages.map((message) => <div className={styles.message} key={message.id}><strong>{message.author}</strong><p>{message.body}</p></div>) : <p className={styles.muted}>{live ? "No messages yet." : "Chat opens when the broadcast is live."}</p>}</div>{live ? <form className={styles.chatForm} onSubmit={submit}><input className={styles.input} value={body} onChange={(event) => setBody(event.target.value)} maxLength={500} placeholder="Sign in to join the conversation" /><button className="sir-btn sir-btn-lime" type="submit">Send</button>{error ? <p className={styles.muted} role="alert">{error}</p> : null}</form> : null}</section>;
}

export default function LiveRoom() {
  const session = useSirSession(); const owner = canProduce(session.user);
  const [state, setState] = useState<LiveState | null>(null); const [playbackUrl, setPlaybackUrl] = useState<string | null>(null); const [cameraChannel, setCameraChannel] = useState<string | null>(null); const [loadError, setLoadError] = useState(""); const [graphics, setGraphics] = useState<{ type: string; content_primary: string; content_secondary?: string | null }[]>([]);
  // The player currently on screen, so a refresh whose sub-request fails can keep it instead of dropping it.
  const playbackUrlRef = useRef<string | null>(null); const cameraChannelRef = useRef<string | null>(null);
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/stream/status", { cache: "no-store", credentials: "include" }); if (!response.ok) throw new Error(await errorText(response, "Live state unavailable"));
      const next = await response.json() as LiveState; setState(next); setLoadError("");
      // Work out the new playback target first and set it once at the end. Blanking it before the fetches made
      // React unmount the player on every 30-second refresh, dropping and reconnecting the viewer's video.
      let nextGraphics: { type: string; content_primary: string; content_secondary?: string | null }[] = []; let nextPlaybackUrl: string | null = null; let nextCameraChannel: string | null = null;
      if (next.isLive) { const production = await fetch("/api/live/production", { cache: "no-store" }); if (production.ok) nextGraphics = ((await production.json()) as { graphics?: { type: string; content_primary: string; content_secondary?: string | null }[] }).graphics ?? []; }
      if (next.isLive && next.publishMode === "browser_camera") { const camera = await fetch("/api/stream/direct-camera", { cache: "no-store" }).catch(() => null); nextCameraChannel = camera?.ok ? (await camera.json() as { channel?: string | null }).channel ?? null : cameraChannelRef.current; }
      else if (next.isLive) { const manifest = await fetch("/api/stream/manifest?experience=main_stage", { cache: "no-store" }).catch(() => null); nextPlaybackUrl = manifest?.ok ? (await manifest.json() as { playbackUrl?: string }).playbackUrl ?? null : playbackUrlRef.current; }
      playbackUrlRef.current = nextPlaybackUrl; cameraChannelRef.current = nextCameraChannel;
      setGraphics(nextGraphics); setPlaybackUrl(nextPlaybackUrl); setCameraChannel(nextCameraChannel);
    } catch (error) {
      // A failed refresh (network blip, server hiccup) keeps whatever is playing; the next successful refresh decides.
      setLoadError(error instanceof Error ? error.message : "Live state unavailable.");
    }
  }, []);
  useEffect(() => { void load(); const id = window.setInterval(() => void load(), 30000); return () => window.clearInterval(id); }, [load]);
  const live = Boolean(state?.isLive);
  const playing = live && Boolean(cameraChannel || playbackUrl);
  const statusLabel = live ? "ON AIR" : state ? "STANDBY" : loadError ? "UNAVAILABLE" : "CHECKING";
  return <div className={styles.page}>
    <SiteHeader session={session} returnTo="/live" />
    <main className={styles.wrap} id="main" tabIndex={-1}>
      <section id="live" className={`${styles.shell} ${playing ? styles.framed : ""}`} aria-labelledby="live-title">
        <div className={styles.liveHeader}>
          <div><span className={styles.eyebrow}>SIR. NETWORK / THE LIVE ROOM</span><h1 className={styles.heading} id="live-title">{state?.title || "The live room"}<span className="sir-dot">.</span></h1><p className={styles.copy}>{state?.headliner ? `${state.headliner} · ` : ""}{live ? "Live broadcast in progress." : "The broadcast is offline right now. The stage connects automatically when the live signal starts."}</p></div>
          <span className={`${styles.status} ${live ? styles.onAir : ""}`}>{statusLabel}</span>
        </div>
        <div className={styles.layout}>
          <section className={styles.panel}>
            <div className={styles.meta}><div><span className={styles.liveBadge}><i />{live ? "Live now" : state ? "Offline" : "Unavailable"}</span><h2>{live ? "Watch live." : "Waiting for the live signal."}</h2><p className={styles.muted}>{loadError || (state ? `${state.playbackStatus || "offline"} · source ${state.source || "offline"}` : "Connecting to the SIR live service…")}</p></div>{owner ? <Link className="sir-btn sir-btn-small sir-btn-out" href="/owner/cockpit">Production Hub</Link> : null}</div>
            {cameraChannel ? <DirectCameraViewer channel={cameraChannel} onChannelUnavailable={load} /> : playbackUrl ? <HlsViewer url={playbackUrl} /> : <div className={styles.playerShell}><div className={styles.stageMessage}><div><strong>Live is happening here.</strong><span>{loadError || (state ? "No provider-backed playback is active." : "Checking live state…")}</span></div></div></div>}
            {graphics.length ? <div className={styles.notice}>{graphics.map((graphic) => <div key={`${graphic.type}-${graphic.content_primary}`}><strong>{graphic.content_primary}</strong>{graphic.content_secondary ? ` · ${graphic.content_secondary}` : ""}</div>)}</div> : null}
            <div className={styles.statusLine}><span className={styles.muted}>Live status refreshes every 30 seconds.</span></div>
          </section>
          <Chat live={live} />
        </div>
      </section>
      <section className={styles.banner} aria-label="The Live District">
        <div className={styles.bannerCopy}>
          <div className={styles.kicker}>SIR. NETWORK / THE LIVE DISTRICT</div>
          <h2>ON<span className={styles.line}>AIR<span className="sir-dot">.</span></span></h2>
          <p>Live broadcasts. Original programming. Culture in motion.</p>
          <div className={styles.row}><Link className="sir-btn sir-btn-lime" href="/social?view=feed">Join the conversation ↗</Link><Link className="sir-btn sir-btn-out" href="/social?view=reels">Watch Reels</Link>{owner ? <Link className="sir-btn sir-btn-out" href="/owner/cockpit">Production Hub</Link> : null}</div>
        </div>
        <div className={styles.bannerArt}><img src="/assets/founder.webp" alt="Sir William G. McCray III in his signature red hat and plaid suit, framed in tilted gold with the SIR. personal wordmark" width={933} height={1400} loading="lazy" /><span className={styles.bannerIndex}>01 / THE LIVE DISTRICT</span></div>
      </section>
      <SiteFooter />
    </main>
    <SiteNav active="live" session={session} returnTo="/live" />
  </div>;
}
