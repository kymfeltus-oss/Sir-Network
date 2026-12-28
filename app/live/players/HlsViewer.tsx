"use client";

import Hls from "hls.js";
import { VolumeX } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import styles from "./players.module.css";
import type { PlayerHealth } from "./playerHealth";
import { useFitStage } from "./useFitStage";

const LOADING_MESSAGE = "Loading live video…";
const RECONNECTING_MESSAGE = "Live video interrupted. Reconnecting…";
const RETRY_MS = 3_000;

type HlsStatus = { url: string; health: PlayerHealth; message: string };

/* Moved from app/live/LiveRoom.tsx (tonight's split: Claude B owns app/live/players/**).
   `children` render inside the player frame, on top of the video (the live-room overlay).
   `framed` (default on, since this player only shows while live): on phones the branded frame fills the screen.
   `onHealthChange` reports connecting / playing / reconnecting; the status note shows only while not playing.
   `controls` shows the browser's own controls (catalog replays need seeking). Live playback hides them; video starts
   muted so autoplay is allowed, and a small "Tap to unmute" pill turns the sound on. */
export default function HlsViewer({ url, framed = true, immersive = false, controls = false, fitToVideo = false, onHealthChange, onAspectRatioChange, onSoundOn, children }: { url: string; framed?: boolean; immersive?: boolean; controls?: boolean; fitToVideo?: boolean; onHealthChange?: (health: PlayerHealth) => void; onAspectRatioChange?: (ratio: number) => void; onSoundOn?: () => void; children?: ReactNode }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  useFitStage(stageRef, framed);
  const [stored, setStored] = useState<HlsStatus>({ url, health: "connecting", message: LOADING_MESSAGE });
  const [videoAspectRatio, setVideoAspectRatio] = useState<number | null>(null);
  // A new URL starts from "connecting" without a state reset inside the effect.
  const status = stored.url === url ? stored : { url, health: "connecting" as const, message: LOADING_MESSAGE };
  const [audio, setAudio] = useState(false);
  const onHealthChangeRef = useRef(onHealthChange);
  useEffect(() => { onHealthChangeRef.current = onHealthChange; }, [onHealthChange]);
  const onAspectRatioChangeRef = useRef(onAspectRatioChange);
  useEffect(() => { onAspectRatioChangeRef.current = onAspectRatioChange; }, [onAspectRatioChange]);
  useEffect(() => { onHealthChangeRef.current?.(status.health); }, [status.health]);
  useEffect(() => { if (fitToVideo) setVideoAspectRatio(null); }, [fitToVideo, url]);

  useEffect(() => {
    const video = videoRef.current; if (!video) return;
    let hls: Hls | null = null; let cancelled = false; let played = false; let retryTimer: number | undefined;
    const report = (health: PlayerHealth, message: string) => { if (!cancelled) setStored({ url, health, message }); };
    const reportAspectRatio = () => {
      if (!fitToVideo || !video.videoWidth || !video.videoHeight) return;
      const ratio = video.videoWidth / video.videoHeight;
      setVideoAspectRatio(ratio);
      onAspectRatioChangeRef.current?.(ratio);
    };
    const clearRetry = () => { if (retryTimer !== undefined) { window.clearTimeout(retryTimer); retryTimer = undefined; } };
    const retry = (action: () => void) => { clearRetry(); retryTimer = window.setTimeout(() => { retryTimer = undefined; if (!cancelled) action(); }, RETRY_MS); };
    const onPlaying = () => { played = true; report("playing", "Live video playing."); };
    const onMetadata = () => { reportAspectRatio(); void video.play().catch(() => undefined); };
    video.addEventListener("playing", onPlaying);
    video.addEventListener("loadedmetadata", onMetadata);
    video.addEventListener("resize", reportAspectRatio);

    const startHls = () => {
      hls?.destroy();
      const player = new Hls({ enableWorker: true, lowLatencyMode: true, backBufferLength: 30 });
      hls = player;
      player.on(Hls.Events.MANIFEST_PARSED, () => { if (!cancelled) void video.play().catch(() => undefined); });
      player.on(Hls.Events.ERROR, (_event, data) => {
        if (cancelled || !data.fatal) return;
        report("reconnecting", RECONNECTING_MESSAGE);
        // hls.js recovery: reload segments after a network error, rebuild the media buffer after a media error,
        // and recreate the player for anything else.
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) retry(() => player.startLoad());
        else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) player.recoverMediaError();
        else retry(startHls);
      });
      player.loadSource(url); player.attachMedia(video);
    };

    const onNativeError = () => {
      // Chrome's own HLS player refuses a stream whose playlists and video pieces are on different sites. hls.js plays it.
      if (!played && Hls.isSupported()) { video.removeEventListener("error", onNativeError); startHls(); return; }
      report("reconnecting", RECONNECTING_MESSAGE);
      retry(() => { video.src = url; video.load(); void video.play().catch(() => undefined); });
    };

    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.addEventListener("error", onNativeError);
      video.src = url;
    } else if (!Hls.isSupported()) {
      report("connecting", "This browser cannot play HLS live video.");
    } else {
      startHls();
    }

    return () => {
      cancelled = true; clearRetry(); hls?.destroy();
      video.removeEventListener("playing", onPlaying); video.removeEventListener("loadedmetadata", onMetadata); video.removeEventListener("resize", reportAspectRatio); video.removeEventListener("error", onNativeError);
      video.pause(); video.removeAttribute("src"); video.load();
    };
  }, [fitToVideo, url]);
  return <div ref={stageRef} className={`${styles.stage} ${framed ? styles.framed : ""} ${immersive ? styles.immersive : ""}`} style={fitToVideo && videoAspectRatio ? { aspectRatio: String(videoAspectRatio) } : undefined}><video ref={videoRef} className={`${styles.video} ${immersive ? styles.immersiveVideo : ""}`} autoPlay muted={!audio} playsInline controls={controls} preload="none" />{status.health !== "playing" ? <div className={styles.note} role="status">{status.message}</div> : null}{!audio && !controls ? <button className={styles.unmuteButton} type="button" onClick={() => { setAudio(true); if (videoRef.current) { videoRef.current.muted = false; void videoRef.current.play().catch(() => undefined); } onSoundOn?.(); }} aria-label="Turn live audio on"><VolumeX size={15} aria-hidden="true" /><span className={styles.unmuteLong}>Tap to unmute</span><span className={styles.unmuteShort}>Unmute</span></button> : null}{children}</div>;
}
