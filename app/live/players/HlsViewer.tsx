"use client";

import Hls from "hls.js";
import { useEffect, useRef, useState, type ReactNode } from "react";
import styles from "./players.module.css";
import { useFitStage } from "./useFitStage";

/* Moved from app/live/LiveRoom.tsx (tonight's split: Claude B owns app/live/players/**).
   `children` render inside the player frame, on top of the video (the live-room overlay).
   `framed` (default on, since this player only shows while live): on phones the branded frame fills the screen. */
export default function HlsViewer({ url, framed = true, immersive = false, children }: { url: string; framed?: boolean; immersive?: boolean; children?: ReactNode }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  useFitStage(stageRef, framed);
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
  return <div ref={stageRef} className={`${styles.stage} ${framed ? styles.framed : ""} ${immersive ? styles.immersive : ""}`}><video ref={videoRef} className={`${styles.video} ${immersive ? styles.immersiveVideo : ""}`} autoPlay muted={!audio} playsInline controls preload="none" /><div className={styles.note} role="status">{message}</div>{!audio ? <button className={styles.audioButton} type="button" onClick={() => { setAudio(true); if (videoRef.current) { videoRef.current.muted = false; void videoRef.current.play().catch(() => undefined); } }}>Enable audio</button> : null}{children}</div>;
}
