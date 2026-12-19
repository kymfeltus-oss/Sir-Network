"use client";

import Link from "next/link";
import { Minimize2, Settings } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { canProduce, useSirSession } from "../_sir/session";
import styles from "./LiveRoom.module.css";
import CatalogVideoPlayer from "./CatalogVideoPlayer";
import DirectCameraViewer from "./players/DirectCameraViewer";
import HlsViewer from "./players/HlsViewer";
import GuestStage from "./GuestStage";
import LiveOverlay from "./overlay/LiveOverlay";
import LiveSocialPanel from "../../components/live-social/LiveSocialPanel";
import StreamerPov from "./StreamerPov";

type LiveState = { isLive?: boolean; active?: boolean; status?: string; state?: string; source?: string; publishMode?: string; playbackStatus?: string; title?: string; headliner?: string; updatedAt?: string };
type LiveGuestParticipant = { id: string; role: "host" | "guest"; status: "admitted" | "connected"; displayName: string; handle?: string | null; mediaChannel: string | null };
type CatalogVideo = { id: number; title: string; category: string; description: string; sourceType: "mux" | "youtube" | "mp4" | "hls"; playbackUrl: string; thumbnailUrl: string; durationLabel: string; featured: boolean; active: boolean };

function errorText(response: Response, message: string) { return response.json().catch(() => ({})).then((body: { error?: string }) => body.error || `${message} (${response.status}).`); }

export default function LiveRoom() {
  const session = useSirSession();
  const owner = canProduce(session.user);
  const router = useRouter();
  const searchParams = useSearchParams();
  const heroStageRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<LiveState | null>(null);
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null);
  const [cameraChannel, setCameraChannel] = useState<string | null>(null);
  const [loadError, setLoadError] = useState("");
  const [graphics, setGraphics] = useState<{ type: string; content_primary: string; content_secondary?: string | null }[]>([]);
  const [viewerCount, setViewerCount] = useState<number | null>(null);
  const [guest, setGuest] = useState<LiveGuestParticipant | null>(null);
  const [hostHandle, setHostHandle] = useState<string | null>(null);
  const [catalogVideos, setCatalogVideos] = useState<CatalogVideo[]>([]);
  const [selectedCatalogId, setSelectedCatalogId] = useState<number | null>(null);
  const [fullscreenDismissed, setFullscreenDismissed] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const playbackUrlRef = useRef<string | null>(null);
  const cameraChannelRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/stream/status", { cache: "no-store", credentials: "include" });
      if (!response.ok) throw new Error(await errorText(response, "Live state unavailable"));
      const next = await response.json() as LiveState;
      setState(next); setLoadError("");
      let nextGraphics: { type: string; content_primary: string; content_secondary?: string | null }[] = [];
      let nextPlaybackUrl: string | null = null;
      let nextCameraChannel: string | null = null;
      if (next.isLive) {
        const production = await fetch("/api/live/production", { cache: "no-store" });
        if (production.ok) nextGraphics = ((await production.json()) as { graphics?: { type: string; content_primary: string; content_secondary?: string | null }[] }).graphics ?? [];
      }
      if (next.isLive && next.publishMode === "browser_camera") {
        const camera = await fetch("/api/stream/direct-camera", { cache: "no-store" }).catch(() => null);
        nextCameraChannel = camera?.ok ? (await camera.json() as { channel?: string | null }).channel ?? null : cameraChannelRef.current;
      } else if (next.isLive) {
        const manifest = await fetch("/api/stream/manifest?experience=main_stage", { cache: "no-store" }).catch(() => null);
        nextPlaybackUrl = manifest?.ok ? (await manifest.json() as { playbackUrl?: string }).playbackUrl ?? null : playbackUrlRef.current;
      }
      playbackUrlRef.current = nextPlaybackUrl; cameraChannelRef.current = nextCameraChannel;
      setGraphics(nextGraphics); setPlaybackUrl(nextPlaybackUrl); setCameraChannel(nextCameraChannel);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Live state unavailable.");
    }
  }, []);

  useEffect(() => { void load(); const id = window.setInterval(() => void load(), 30000); return () => window.clearInterval(id); }, [load]);

  useEffect(() => {
    let cancelled = false;
    const loadCatalog = async () => {
      const response = await fetch("/api/live/catalog", { cache: "no-store" }).catch(() => null);
      if (!response?.ok || cancelled) return;
      const body = await response.json().catch(() => ({})) as { items?: CatalogVideo[] };
      if (!cancelled) setCatalogVideos(Array.isArray(body.items) ? body.items : []);
    };
    void loadCatalog(); const id = window.setInterval(() => void loadCatalog(), 30000);
    return () => { cancelled = true; window.clearInterval(id); };
  }, []);

  const live = Boolean(state?.isLive);
  useEffect(() => {
    if (!live) { setViewerCount(null); return; }
    const randomHex = (length: number) => { let value = ""; while (value.length < length) value += Math.random().toString(16).slice(2); return value.slice(0, length); };
    const viewerIdRef = { current: typeof window.crypto?.randomUUID === "function" ? window.crypto.randomUUID() : `${randomHex(8)}-${randomHex(4)}-${randomHex(4)}-${randomHex(4)}-${randomHex(12)}` };
    let leaving = false;
    const heartbeat = (isLeaving = false) => {
      if (isLeaving && leaving) return; if (isLeaving) leaving = true;
      void fetch("/api/live/presence", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ viewerId: viewerIdRef.current, leaving: isLeaving }), keepalive: isLeaving, cache: "no-store" })
        .then(async (response) => { if (!response.ok) return; const body = await response.json() as { viewers?: unknown }; if (!isLeaving && typeof body.viewers === "number") setViewerCount(body.viewers); })
        .catch(() => undefined);
    };
    heartbeat(); const timer = window.setInterval(() => heartbeat(), 20000); const leave = () => heartbeat(true); window.addEventListener("pagehide", leave);
    return () => { window.clearInterval(timer); window.removeEventListener("pagehide", leave); heartbeat(true); };
  }, [live]);

  useEffect(() => {
    if (!live) { setGuest(null); setHostHandle(null); return; }
    let cancelled = false;
    const loadGuest = async () => {
      const response = await fetch("/api/live/session", { cache: "no-store" }).catch(() => null);
      if (!response?.ok || cancelled) return;
      const body = await response.json().catch(() => ({})) as { participants?: LiveGuestParticipant[] };
      const participants = body.participants ?? []; const host = participants.find((participant) => participant.role === "host");
      setHostHandle(host?.handle ?? null);
      setGuest(participants.find((participant) => participant.role === "guest" && ["admitted", "connected"].includes(participant.status) && participant.mediaChannel) ?? null);
    };
    void loadGuest(); const timer = window.setInterval(() => void loadGuest(), 5000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [live]);

  const requestedCatalogId = Number(searchParams.get("catalog"));
  const queryCatalog = Number.isSafeInteger(requestedCatalogId) && requestedCatalogId > 0 ? catalogVideos.find((video) => video.id === requestedCatalogId) : undefined;
  const chosenCatalog = selectedCatalogId ? catalogVideos.find((video) => video.id === selectedCatalogId) : queryCatalog;
  const catalogVideo = !live ? chosenCatalog ?? catalogVideos.find((video) => video.featured) ?? catalogVideos[0] : undefined;
  const chooseCatalog = (id: number) => {
    setSelectedCatalogId(id); router.replace(`/live?catalog=${encodeURIComponent(String(id))}`, { scroll: false });
    window.requestAnimationFrame(() => heroStageRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const browseCatalog = () => {
    router.push("/live/hub");
  };
  const playing = live && Boolean(cameraChannel || playbackUrl) || Boolean(catalogVideo?.playbackUrl);
  const guestChannel = guest?.mediaChannel ?? null;
  const streamerPovOpen = searchParams.get("mode") === "streamer";
  if (streamerPovOpen) return <StreamerPov live={live} playbackUrl={playbackUrl} cameraChannel={cameraChannel} viewerCount={viewerCount} canTest={owner || process.env.NODE_ENV !== "production"} onExit={() => router.replace("/live?browse=1")} />;

  const hostPlayer = live && cameraChannel
    ? <DirectCameraViewer channel={cameraChannel} framed={false} onChannelUnavailable={load}><LiveOverlay /></DirectCameraViewer>
    : live && playbackUrl ? <HlsViewer url={playbackUrl} framed={false}><LiveOverlay /></HlsViewer> : null;
  const catalogPlayer = catalogVideo ? <CatalogVideoPlayer url={catalogVideo.playbackUrl} sourceType={catalogVideo.sourceType} title={catalogVideo.title} /> : null;
  const player = hostPlayer && guestChannel
    ? <GuestStage className={styles.guestStage} host={hostPlayer} guest={<DirectCameraViewer channel={guestChannel} framed={false} onChannelUnavailable={() => setGuest(null)} />} guestStatus={guest?.status} guestLabel={guest?.displayName || "Guest"} />
    : hostPlayer || catalogPlayer;
  const statusLabel = live ? "ON AIR" : catalogVideo ? "CATALOG" : state ? "STANDBY" : loadError ? "UNAVAILABLE" : "CHECKING";
  const sourceLabel = live ? state?.publishMode === "browser_camera" ? "browser camera" : state?.source || "live stream" : catalogVideo ? `${catalogVideo.sourceType} · ${catalogVideo.category}` : "offline";
  const pageTitle = live ? state?.title || "The live room" : catalogVideo?.title || "The live room";
  const streamConnection = !live ? "OFFLINE" : cameraChannel ? "CAMERA FEED CONNECTED" : playbackUrl ? "READY · LIVE PLAYBACK" : "WAITING FOR PLAYBACK";
  const fullViewportActive = live && !fullscreenDismissed && searchParams.get("browse") !== "1";

  return <div className={styles.page}>
    <a className={styles.skip} href="#live-stage">Skip to live stage</a>
    <main className={styles.wrap} id="main" tabIndex={-1}>
      <section id="live" className={styles.shell} aria-labelledby="live-title">
        <div className={styles.liveChrome}>
          <Link className={styles.backButton} href="/" aria-label="Back to SIR. NETWORK home">←</Link>
          <div className={styles.identity}><span className={styles.eyebrow}>SIR. NETWORK / LIVE HUB</span><h1 className={styles.heading} id="live-title">{pageTitle}<span className="sir-dot">.</span></h1><p className={styles.copy}>{state?.headliner ? `${state.headliner} · ` : ""}{live ? "Live broadcast in progress." : catalogVideo?.description || "Browse the Live Hub catalog while the broadcast is standing by."}</p></div>
          <div className={styles.chromeActions}><span className={`${styles.status} ${live ? styles.onAir : ""}`} role="status">{statusLabel}</span><span className={styles.viewerPill}>{viewerCount == null ? live ? "Viewers loading…" : "0 viewers" : `${viewerCount.toLocaleString()} ${viewerCount === 1 ? "viewer" : "viewers"}`}</span><div className={styles.optionsWrap}><button className={styles.optionsButton} type="button" onClick={() => setOptionsOpen((current) => !current)} aria-expanded={optionsOpen} aria-controls="live-stream-options"><Settings size={15} aria-hidden="true" /><span>Stream options</span></button>{optionsOpen ? <div className={styles.optionsMenu} id="live-stream-options" role="status"><strong>Stream status</strong><dl><div><dt>Connection</dt><dd>{streamConnection}</dd></div><div><dt>Source</dt><dd>{sourceLabel}</dd></div><div><dt>Playback</dt><dd>{state?.playbackStatus || "standby"}</dd></div></dl></div> : null}</div><Link className={styles.ownerLink} href="/live?mode=streamer">Streamer POV</Link></div>
        </div>
        <div className={styles.layout}>
          <section className={`${styles.panel} ${fullViewportActive ? styles.fullscreenPanel : ""}`} id="live-stage">
            <div ref={heroStageRef} className={`${styles.playerViewport} ${fullViewportActive ? styles.fullViewport : ""}`}>
              {player || <div className={styles.playerShell}><div className={styles.stageMessage}><div><strong>{catalogVideos.length ? "Choose a Live Hub video." : "Live is happening here."}</strong><span>{loadError || (state ? "No active catalog video is configured." : "Checking live state…")}</span>{!live ? <Link className={styles.hubAction} href="/live/hub">Open Live Hub</Link> : null}</div></div></div>}
              {graphics.length ? <div className={styles.notice}>{graphics.map((graphic) => <div key={`${graphic.type}-${graphic.content_primary}`}><strong>{graphic.content_primary}</strong>{graphic.content_secondary ? ` · ${graphic.content_secondary}` : ""}</div>)}</div> : null}
              {!playing && loadError ? <div className={styles.errorNotice} role="status">{loadError}</div> : null}
              {fullViewportActive ? <button className={styles.browseButton} type="button" onClick={browseCatalog}><Minimize2 size={15} aria-hidden="true" /> Exit fullscreen / Browse Live Hub</button> : null}
              {live ? <aside className={styles.socialOverlay} aria-label="Live social controls"><LiveSocialPanel hostHandle={hostHandle ?? undefined} liveUrl="/live" showModeration={owner} /></aside> : null}
            </div>
            {catalogVideo && !live ? <div className={styles.heroMeta}><div><span className={styles.eyebrow}>{catalogVideo.category}{catalogVideo.durationLabel ? ` · ${catalogVideo.durationLabel}` : ""}</span><h2>{catalogVideo.title}</h2><p>{catalogVideo.description || "A Live Hub selection from SIR. NETWORK."}</p></div><button className="sir-btn sir-btn-lime" type="button" onClick={() => chooseCatalog(catalogVideo.id)}>Watch Now ↗</button></div> : null}
          </section>
        </div>
        <section className={styles.hubPrompt} aria-label="Live Hub">
          <div><span className={styles.eyebrow}>LIVE HUB / REPLAYS</span><h2>Previous streams, organized for anytime viewing<span className="sir-dot">.</span></h2><p>Browse the replay dashboard for prior broadcasts, then come back here when the city goes live.</p></div>
          <Link className={styles.hubAction} href="/live/hub">Browse Live Hub</Link>
        </section>
      </section>
    </main>
  </div>;
}
