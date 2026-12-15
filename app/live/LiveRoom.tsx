"use client";

import Hls from "hls.js";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { canProduce, useSirSession } from "../_sir/session";
import { SiteFooter, SiteHeader, SiteNav } from "../_sir/SiteShell";
import styles from "./LiveRoom.module.css";

type LiveState = { isLive?: boolean; active?: boolean; status?: string; state?: string; source?: string; publishMode?: string; playbackStatus?: string; title?: string; headliner?: string; updatedAt?: string };
type Signal = { id: string; senderId: string; targetId: string | null; payload: Record<string, any>; created: number };

function errorText(response: Response, message: string) { return response.json().catch(() => ({})).then((body: { error?: string }) => body.error || `${message} (${response.status}).`); }

function DirectCameraViewer({ channel }: { channel: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const clientIdRef = useRef(`viewer-${crypto.randomUUID()}`);
  const cursorRef = useRef(0);
  const [message, setMessage] = useState("Connecting to the camera publisher…");
  const send = useCallback(async (payload: Record<string, unknown>, targetId?: string) => { await fetch("/api/live/signaling", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ channel, senderId: clientIdRef.current, targetId: targetId ?? null, payload }) }); }, [channel]);
  useEffect(() => {
    let cancelled = false;
    const peer = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
    peer.ontrack = (event) => { if (videoRef.current && event.streams[0]) { videoRef.current.srcObject = event.streams[0]; void videoRef.current.play().catch(() => undefined); setMessage("Camera feed connected."); } };
    peer.onicecandidate = (event) => { if (event.candidate) void send({ type: "ice", targetId: "publisher", senderId: clientIdRef.current, candidate: event.candidate.toJSON() }); };
    void send({ type: "viewer-ready", viewerId: clientIdRef.current });
    const poll = async () => {
      if (cancelled) return;
      try {
        const response = await fetch(`/api/live/signaling?channel=${encodeURIComponent(channel)}&targetId=${encodeURIComponent(clientIdRef.current)}&after=${cursorRef.current}`, { cache: "no-store" });
        if (response.ok) {
          const body = await response.json() as { signals?: Signal[] };
          for (const signal of body.signals ?? []) {
            cursorRef.current = Math.max(cursorRef.current, signal.created);
            const payload = signal.payload;
            if (payload.type === "offer" && payload.sdp && peer.signalingState === "stable") {
              await peer.setRemoteDescription(payload.sdp as RTCSessionDescriptionInit);
              const answer = await peer.createAnswer(); await peer.setLocalDescription(answer);
              await send({ type: "answer", viewerId: clientIdRef.current, publisherId: payload.publisherId, sdp: answer }, signal.senderId);
            } else if (payload.type === "ice" && payload.candidate) await peer.addIceCandidate(payload.candidate as RTCIceCandidateInit).catch(() => undefined);
            else if (payload.type === "publisher-offline") setMessage("The camera publisher is offline.");
          }
        }
      } catch { if (!cancelled) setMessage("Camera signaling is unavailable. Retrying…"); }
      if (!cancelled) window.setTimeout(() => void poll(), 1000);
    };
    void poll();
    return () => { cancelled = true; peer.close(); if (videoRef.current) videoRef.current.srcObject = null; };
  }, [channel, send]);
  return <div className={styles.playerShell}><video ref={videoRef} className={styles.cameraVideo} autoPlay muted playsInline controls /><div className={styles.stageNote} role="status">{message}</div></div>;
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
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/stream/status", { cache: "no-store", credentials: "include" }); if (!response.ok) throw new Error(await errorText(response, "Live state unavailable"));
      const next = await response.json() as LiveState; setState(next); setLoadError(""); setPlaybackUrl(null); setCameraChannel(null); setGraphics([]);
      if (next.isLive) { const production = await fetch("/api/live/production", { cache: "no-store" }); if (production.ok) setGraphics(((await production.json()) as { graphics?: { type: string; content_primary: string; content_secondary?: string | null }[] }).graphics ?? []); }
      if (next.isLive && next.publishMode === "browser_camera") { const camera = await fetch("/api/stream/direct-camera", { cache: "no-store" }); if (camera.ok) setCameraChannel((await camera.json() as { channel?: string | null }).channel ?? null); }
      else if (next.isLive) { const manifest = await fetch("/api/stream/manifest?experience=main_stage", { cache: "no-store" }); if (manifest.ok) setPlaybackUrl((await manifest.json() as { playbackUrl?: string }).playbackUrl ?? null); }
    } catch (error) { setLoadError(error instanceof Error ? error.message : "Live state unavailable."); setState(null); setPlaybackUrl(null); setCameraChannel(null); }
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
            {cameraChannel ? <DirectCameraViewer channel={cameraChannel} /> : playbackUrl ? <HlsViewer url={playbackUrl} /> : <div className={styles.playerShell}><div className={styles.stageMessage}><div><strong>Live is happening here.</strong><span>{loadError || (state ? "No provider-backed playback is active." : "Checking live state…")}</span></div></div></div>}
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
