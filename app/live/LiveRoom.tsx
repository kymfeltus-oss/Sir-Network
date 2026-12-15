"use client";

import Hls from "hls.js";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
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
  return <div className={styles.playerShell}><video ref={videoRef} className={styles.cameraVideo} autoPlay muted playsInline controls /><div className={styles.stageMessage}>{message}</div></div>;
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
  return <div className={styles.playerShell}><video ref={videoRef} className={styles.video} autoPlay muted={!audio} playsInline controls preload="none" /><div className={styles.stageMessage}>{message}</div>{!audio ? <button className={styles.audioButton} type="button" onClick={() => { setAudio(true); if (videoRef.current) { videoRef.current.muted = false; void videoRef.current.play().catch(() => undefined); } }}>Enable audio</button> : null}</div>;
}

function Chat({ live }: { live: boolean }) {
  const [messages, setMessages] = useState<{ id: number; author: string; body: string }[]>([]); const [body, setBody] = useState(""); const [error, setError] = useState("");
  const load = useCallback(async () => { if (!live) return; const response = await fetch("/api/live/chat", { cache: "no-store" }); if (response.ok) { const data = await response.json() as { messages?: { id: number; author: string; body: string }[] }; setMessages(data.messages ?? []); } }, [live]);
  useEffect(() => { void load(); if (!live) return; const id = window.setInterval(() => void load(), 5000); return () => window.clearInterval(id); }, [load, live]);
  const submit = async (event: React.FormEvent) => { event.preventDefault(); setError(""); if (!body.trim()) return; const response = await fetch("/api/live/chat", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body }) }); if (!response.ok) { setError(await errorText(response, "Chat unavailable")); return; } setBody(""); void load(); };
  return <section className={`${styles.panel} ${styles.chat}`}><div><span className={styles.eyebrow}>Live conversation</span><h2>Chat</h2></div><div className={styles.chatList}>{messages.length ? messages.map((message) => <div className={styles.message} key={message.id}><strong>{message.author}</strong><p>{message.body}</p></div>) : <p className={styles.muted}>{live ? "No messages yet." : "Chat opens when the broadcast is live."}</p>}</div>{live ? <form className={styles.chatForm} onSubmit={submit}><input className={styles.input} value={body} onChange={(event) => setBody(event.target.value)} maxLength={500} placeholder="Sign in to join the conversation" /><button className={styles.button} type="submit">Send</button>{error ? <p className={styles.muted}>{error}</p> : null}</form> : null}</section>;
}

export default function LiveRoom() {
  const [state, setState] = useState<LiveState | null>(null); const [playbackUrl, setPlaybackUrl] = useState<string | null>(null); const [cameraChannel, setCameraChannel] = useState<string | null>(null); const [loadError, setLoadError] = useState(""); const [owner, setOwner] = useState(false); const [graphics, setGraphics] = useState<{ type: string; content_primary: string; content_secondary?: string | null }[]>([]);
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
  useEffect(() => { fetch("/api/me", { cache: "no-store" }).then((response) => response.ok ? response.json() : null).then((data: { user?: { admin?: boolean; role?: string } } | null) => { const role = String(data?.user?.role || "").toLowerCase(); setOwner(Boolean(data?.user?.admin) || ["owner", "producer"].includes(role)); }).catch(() => setOwner(false)); }, []);
  const live = Boolean(state?.isLive);
  return <div className={styles.page}><header className={styles.header}><Link className={styles.brand} href="/#discover">SIR<span>.</span> NETWORK</Link><div className={styles.headerLinks}><Link className={styles.link} href="/#discover">Back to SIR</Link>{owner ? <Link className={styles.ownerLink} href="/owner/cockpit">Production Hub</Link> : null}</div></header><main className={styles.main}><span className={styles.eyebrow}>SIR. NETWORK / LIVE ROOM</span><h1 className={styles.heading}>{state?.title || "The live room."}</h1><p className={styles.copy}>{state?.headliner ? `${state.headliner} · ` : ""}{live ? "Live broadcast in progress." : "The broadcast is currently offline. This surface will connect when a real production signal is available."}</p><div className={styles.layout}><section className={styles.panel}><div className={styles.meta}><div><span className={styles.liveBadge}><i />{live ? "Live now" : state ? "Offline" : "Unavailable"}</span><h2>{live ? "Watch live." : "Waiting for the live signal."}</h2><p className={styles.muted}>{loadError || (state ? `${state.playbackStatus || "offline"} · source ${state.source || "offline"}` : "Connecting to the SIR live service…")}</p></div>{live ? <span className={styles.muted}>Real-time state</span> : null}</div>{cameraChannel ? <DirectCameraViewer channel={cameraChannel} /> : playbackUrl ? <HlsViewer url={playbackUrl} /> : <div className={styles.playerShell}><div className={styles.stageMessage}>{loadError || (state ? "No provider-backed playback is active." : "Checking live state…")}</div></div>}{graphics.length ? <div className={styles.notice}>{graphics.map((graphic) => <div key={`${graphic.type}-${graphic.content_primary}`}><strong>{graphic.content_primary}</strong>{graphic.content_secondary ? ` · ${graphic.content_secondary}` : ""}</div>)}</div> : null}<div className={styles.statusLine}><span className={styles.muted}>Status polling: immediate + 30 seconds.</span></div></section><Chat live={live} /></div><p className={styles.footer}>Live playback, camera, chat, and production state are supplied by the configured provider and SIR database. No sample or simulated stream is used.</p></main></div>;
}
