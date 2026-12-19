"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { canProduce, useSirSession } from "../_sir/session";
import { SiteFooter, SiteHeader, SiteNav } from "../_sir/SiteShell";
import styles from "./LiveRoom.module.css";
import DirectCameraViewer from "./players/DirectCameraViewer";
import HlsViewer from "./players/HlsViewer";
import GuestStage from "./GuestStage";
import LiveOverlay from "./overlay/LiveOverlay";
import StreamerPov from "./StreamerPov";

type LiveState = { isLive?: boolean; active?: boolean; status?: string; state?: string; source?: string; publishMode?: string; playbackStatus?: string; title?: string; headliner?: string; updatedAt?: string };
type LiveGuestParticipant = { id: string; role: "host" | "guest"; status: "admitted" | "connected"; displayName: string; mediaChannel: string | null };

function errorText(response: Response, message: string) { return response.json().catch(() => ({})).then((body: { error?: string }) => body.error || `${message} (${response.status}).`); }

export default function LiveRoom() {
  const session = useSirSession(); const owner = canProduce(session.user);
  const router = useRouter(); const searchParams = useSearchParams();
  const [state, setState] = useState<LiveState | null>(null); const [playbackUrl, setPlaybackUrl] = useState<string | null>(null); const [cameraChannel, setCameraChannel] = useState<string | null>(null); const [loadError, setLoadError] = useState(""); const [graphics, setGraphics] = useState<{ type: string; content_primary: string; content_secondary?: string | null }[]>([]); const [viewerCount, setViewerCount] = useState<number | null>(null); const [guest, setGuest] = useState<LiveGuestParticipant | null>(null);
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
  useEffect(() => {
    if (!live) { setViewerCount(null); return; }
    const randomHex = (length: number) => { let value = ""; while (value.length < length) value += Math.random().toString(16).slice(2); return value.slice(0, length); };
    const viewerIdRef = { current: typeof window.crypto?.randomUUID === "function" ? window.crypto.randomUUID() : `${randomHex(8)}-${randomHex(4)}-${randomHex(4)}-${randomHex(4)}-${randomHex(12)}` };
    let leaving = false;
    const heartbeat = (isLeaving = false) => {
      if (isLeaving && leaving) return;
      if (isLeaving) leaving = true;
      void fetch("/api/live/presence", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ viewerId: viewerIdRef.current, leaving: isLeaving }), keepalive: isLeaving, cache: "no-store" })
        .then(async (response) => { if (!response.ok) return; const body = await response.json() as { viewers?: unknown }; if (!isLeaving && typeof body.viewers === "number") setViewerCount(body.viewers); })
        .catch(() => undefined);
    };
    heartbeat();
    const timer = window.setInterval(() => heartbeat(), 20_000);
    const leave = () => heartbeat(true);
    window.addEventListener("pagehide", leave);
    return () => { window.clearInterval(timer); window.removeEventListener("pagehide", leave); heartbeat(true); };
  }, [live]);
  useEffect(() => {
    if (!live) { setGuest(null); return; }
    let cancelled = false;
    const loadGuest = async () => {
      const response = await fetch("/api/live/session", { cache: "no-store" }).catch(() => null);
      if (!response?.ok || cancelled) return;
      const body = await response.json().catch(() => ({})) as { participants?: LiveGuestParticipant[] };
      const next = (body.participants ?? []).find((participant) => participant.role === "guest" && ["admitted", "connected"].includes(participant.status) && participant.mediaChannel) ?? null;
      setGuest(next);
    };
    void loadGuest();
    const timer = window.setInterval(() => void loadGuest(), 5000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [live]);
  const playing = live && Boolean(cameraChannel || playbackUrl);
  const guestChannel = guest?.mediaChannel ?? null;
  if (searchParams.get("mode") === "streamer") return <StreamerPov live={live} playbackUrl={playbackUrl} cameraChannel={cameraChannel} viewerCount={viewerCount} canTest={owner || process.env.NODE_ENV !== "production"} onExit={() => router.replace("/live")} />;
  const hostPlayer = cameraChannel ? <DirectCameraViewer channel={cameraChannel} framed={!guestChannel} onChannelUnavailable={load}><LiveOverlay /></DirectCameraViewer> : playbackUrl ? <HlsViewer url={playbackUrl} framed={!guestChannel}><LiveOverlay /></HlsViewer> : null;
  const player = hostPlayer && guestChannel ? <GuestStage host={hostPlayer} guest={<DirectCameraViewer channel={guestChannel} framed={false} onChannelUnavailable={() => setGuest(null)} />} guestStatus={guest?.status} guestLabel={guest?.displayName || "Guest"} /> : hostPlayer;
  const statusLabel = live ? "ON AIR" : state ? "STANDBY" : loadError ? "UNAVAILABLE" : "CHECKING";
  const sourceLabel = state?.publishMode === "browser_camera" ? "browser camera" : state?.source || "offline";
  return <div className={styles.page}>
    <SiteHeader session={session} returnTo="/live" />
    <main className={styles.wrap} id="main" tabIndex={-1}>
      <section id="live" className={`${styles.shell} ${playing ? styles.framed : ""}`} aria-labelledby="live-title">
        <div className={styles.liveHeader}>
          <div><span className={styles.eyebrow}>SIR. NETWORK / THE LIVE ROOM</span><h1 className={styles.heading} id="live-title">{state?.title || "The live room"}<span className="sir-dot">.</span></h1><p className={styles.copy}>{state?.headliner ? `${state.headliner} · ` : ""}{live ? "Live broadcast in progress." : "The broadcast is offline right now. The stage connects automatically when the live signal starts."}</p></div>
          <span className={`${styles.status} ${live ? styles.onAir : ""}`}>{statusLabel}</span>
        </div>
        <div className={`${styles.layout} ${styles.layoutSingle}`}>
          <section className={styles.panel}>
            <div className={styles.meta}><div><span className={styles.liveBadge}><i />{live ? "Live now" : state ? "Offline" : "Unavailable"}</span><h2>{live ? "Watch live." : "Waiting for the live signal."}</h2><p className={styles.muted}>{loadError || (state ? `${state.playbackStatus || "offline"} · source ${sourceLabel}` : "Connecting to the SIR live service…")}</p></div>{owner ? <Link className="sir-btn sir-btn-small sir-btn-out" href="/owner/cockpit">Production Hub</Link> : null}</div>
            {player || <div className={styles.playerShell}><div className={styles.stageMessage}><div><strong>Live is happening here.</strong><span>{loadError || (state ? "No provider-backed playback is active." : "Checking live state…")}</span></div></div></div>}
            {graphics.length ? <div className={styles.notice}>{graphics.map((graphic) => <div key={`${graphic.type}-${graphic.content_primary}`}><strong>{graphic.content_primary}</strong>{graphic.content_secondary ? ` · ${graphic.content_secondary}` : ""}</div>)}</div> : null}
            <div className={styles.statusLine}><span className={styles.muted}>{viewerCount == null ? "Viewer count is loading…" : `${viewerCount.toLocaleString()} ${viewerCount === 1 ? "viewer" : "viewers"} watching now.`}</span><span className={styles.muted}>Live status refreshes every 30 seconds.</span><Link className="sir-btn sir-btn-small sir-btn-out" href="/live?mode=streamer">Streamer POV</Link></div>
          </section>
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
