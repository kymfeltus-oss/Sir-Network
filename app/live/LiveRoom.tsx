"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { canProduce, useSirSession } from "../_sir/session";
import { SiteHeader, SiteNav, type SiteBrandLogo } from "../_sir/SiteShell";
import styles from "./LiveRoom.module.css";
import frameStyles from "./StreamFrame.module.css";
import CatalogVideoPlayer from "./CatalogVideoPlayer";
import { useReplayView } from "@/lib/live/track-views";
import DirectCameraViewer from "./players/DirectCameraViewer";
import HlsViewer from "./players/HlsViewer";
import type { PlayerHealth } from "./players/playerHealth";
import GuestStage from "./GuestStage";
import LiveOverlay from "./overlay/LiveOverlay";
import { useCoinCheckoutReturn } from "./overlay/useCoinCheckoutReturn";
import { useLiveFeed } from "./overlay/useLiveFeed";
import StreamerPov from "./StreamerPov";
import SocietyLiveGateScreen from "./SocietyLiveGateScreen";
import OfflineWelcome from "./OfflineWelcome";
import { StreamBackdrop, useStreamOrientation } from "./streamStage";
import { unlockCohostAudio } from "../../components/graphics/cohostAudio";
import GraphicsRenderer from "../../components/graphics/GraphicsRenderer";
import { hasMotion, type BroadcastMotion } from "../../lib/owner/broadcast-motion";
import type { GraphicsRenderModel, OwnerGraphicsTheme } from "../../lib/owner/graphics-data-plane";

type LiveState = { isLive?: boolean; active?: boolean; status?: string; state?: string; source?: string; publishMode?: string; playbackStatus?: string; title?: string; headliner?: string; updatedAt?: string; locked?: boolean; code?: string; minTierRank?: number; requiredTier?: string };
type LiveGuestParticipant = { id: string; role: "host" | "guest"; status: "admitted" | "connected"; displayName: string; handle?: string | null; mediaChannel: string | null };
type CatalogVideo = { id: number; title: string; category: string; description: string; sourceType: "mux" | "youtube" | "mp4" | "hls"; playbackUrl: string; thumbnailUrl: string; durationLabel: string; featured: boolean; active: boolean };
type ProductionGraphicsResponse = { graphics?: GraphicsRenderModel[]; theme?: OwnerGraphicsTheme | null; motion?: BroadcastMotion | null; locked?: boolean; minTierRank?: number };

async function errorInfo(response: Response, message: string) {
  const body = await response.json().catch(() => ({})) as { error?: string; detail?: string; code?: string; minTierRank?: number };
  return { message: body.error || body.detail || `${message} (${response.status}).`, code: body.code, minTierRank: body.minTierRank };
}

const BRAND_LOGO: SiteBrandLogo = { src: "/assets/sir-network-gold-crown-logo.webp", width: 1536, height: 1024 };

/* After a failed status or source lookup, try again soon instead of waiting for the next 30-second refresh. */
const LOAD_RETRY_MS = 5_000;

/* Descriptions pasted from YouTube can run to thousands of characters: long ones open on request. */
const LONG_DESCRIPTION = 280;
function VideoDescription({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > LONG_DESCRIPTION;
  return <>
    <p className={long && !open ? styles.descriptionClamped : undefined}>{text}</p>
    {long ? <button className={styles.descriptionToggle} type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)}>{open ? "Show less" : "Show more"}</button> : null}
  </>;
}

/* `streamerPovAllowed` is set only by app/live/stream/page.tsx after a server-side owner check; without it
   `?mode=streamer` shows the regular viewer room. `initialLive` is the live state the page was served with, so the
   first paint is already the right screen; the status polling below takes over from it. */
export default function LiveRoom({ streamerPovAllowed = false, initialLive }: { streamerPovAllowed?: boolean; initialLive?: boolean }) {
  const session = useSirSession();
  const owner = canProduce(session.user);
  const router = useRouter();
  const searchParams = useSearchParams();
  const heroStageRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLElement>(null);
  const pictureRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<LiveState | null>(null);
  const [locked, setLocked] = useState<{ minTierRank: number } | null>(null);
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null);
  const [cameraChannel, setCameraChannel] = useState<string | null>(null);
  const [loadError, setLoadError] = useState("");
  const [graphics, setGraphics] = useState<GraphicsRenderModel[]>([]);
  const [graphicsTheme, setGraphicsTheme] = useState<OwnerGraphicsTheme | null>(null);
  const [motion, setMotion] = useState<BroadcastMotion | null>(null);
  const [viewerCount, setViewerCount] = useState<number | null>(null);
  const [guests, setGuests] = useState<LiveGuestParticipant[]>([]);
  // One choice for the whole stage: a tap on Unmute turns on the host and every guest.
  const [soundOn, setSoundOn] = useState(false);
  const [hostHandle, setHostHandle] = useState<string | null>(null);
  const [catalogVideos, setCatalogVideos] = useState<CatalogVideo[]>([]);
  const [selectedCatalogId, setSelectedCatalogId] = useState<number | null>(null);
  // Raised by Watch Now: the catalog video restarts with sound (see CatalogVideoPlayer `soundStart`).
  const [soundStart, setSoundStart] = useState(0);
  const [hostHealth, setHostHealth] = useState<PlayerHealth>("connecting");
  const retryTimerRef = useRef<number | undefined>(undefined);
  // A coin checkout started in this room returns here (?coins=…); read once, shown live or off air.
  const checkoutReturn = useCoinCheckoutReturn();

  /* One live-state read: status, then the media source for it. A failed source lookup never falls back to the
     previous broadcast's playback URL or camera channel: the source is cleared, the error is shown and the read is
     retried shortly. */
  const load = useCallback(async () => {
    window.clearTimeout(retryTimerRef.current);
    let next: LiveState;
    try {
      const response = await fetch("/api/stream/status", { cache: "no-store", credentials: "include" });
      if (!response.ok) {
        const detail = await errorInfo(response, "Live state unavailable");
        throw new Error(detail.message);
      }
      next = await response.json() as LiveState;
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Live state unavailable.");
      retryTimerRef.current = window.setTimeout(() => void load(), LOAD_RETRY_MS);
      return;
    }
    setState(next);
    if (next.locked && next.code === "SOCIETY_REQUIRED") {
      setLocked({ minTierRank: next.minTierRank ?? 1 });
      setGraphics([]); setGraphicsTheme(null); setMotion(null); setPlaybackUrl(null); setCameraChannel(null); setLoadError("");
      return;
    }
    setLocked(null);
    if (!next.isLive) {
      setGraphics([]); setGraphicsTheme(null); setMotion(null); setPlaybackUrl(null); setCameraChannel(null); setLoadError("");
      return;
    }
    const [production, source] = await Promise.allSettled([
      fetch("/api/live/production", { cache: "no-store", credentials: "include" }).then(async (response) => {
        if (!response.ok) throw new Error((await errorInfo(response, "Live graphics unavailable")).message);
        return (await response.json()) as ProductionGraphicsResponse;
      }),
      next.publishMode === "browser_camera"
        ? fetch("/api/stream/direct-camera", { cache: "no-store" }).then(async (response) => {
          if (!response.ok) {
            const detail = await errorInfo(response, "Live camera lookup failed");
            const error = new Error(detail.message) as Error & { code?: string; minTierRank?: number };
            error.code = detail.code; error.minTierRank = detail.minTierRank;
            throw error;
          }
          return { cameraChannel: (await response.json() as { channel?: string | null }).channel ?? null, playbackUrl: null };
        })
        : fetch("/api/stream/manifest?experience=main_stage", { cache: "no-store" }).then(async (response) => {
          if (!response.ok) {
            const detail = await errorInfo(response, "Live playback lookup failed");
            const error = new Error(detail.message) as Error & { code?: string; minTierRank?: number };
            error.code = detail.code; error.minTierRank = detail.minTierRank;
            throw error;
          }
          return { cameraChannel: null, playbackUrl: (await response.json() as { playbackUrl?: string | null }).playbackUrl ?? null };
        }),
    ]);
    // The level was raised between the status read and this one: show the gate, and none of the broadcast.
    if (production.status === "fulfilled" && production.value.locked) {
      setLocked({ minTierRank: production.value.minTierRank ?? 1 });
      setGraphics([]); setGraphicsTheme(null); setMotion(null); setPlaybackUrl(null); setCameraChannel(null); setLoadError("");
      return;
    }
    // Graphics are secondary: a failed read hides them rather than keeping ones that may have been taken off air.
    setGraphics(production.status === "fulfilled" ? production.value.graphics ?? [] : []);
    setGraphicsTheme(production.status === "fulfilled" ? production.value.theme ?? null : null);
    setMotion(production.status === "fulfilled" ? production.value.motion ?? null : null);
    // A failed read keeps the current view, so the picture does not jump.
    if (source.status === "fulfilled") {
      setCameraChannel(source.value.cameraChannel); setPlaybackUrl(source.value.playbackUrl); setLoadError("");
    } else {
      setCameraChannel(null); setPlaybackUrl(null);
      if (source.reason?.code === "SOCIETY_REQUIRED") {
        setLocked({ minTierRank: source.reason.minTierRank ?? 1 });
        setLoadError("");
      } else {
        setLoadError(source.reason instanceof Error ? source.reason.message : "Live video source unavailable.");
        retryTimerRef.current = window.setTimeout(() => void load(), LOAD_RETRY_MS);
      }
    }
  }, []);

  const live = Boolean(state?.isLive);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => {
      if (cancelled) return;
      await load();
      if (!cancelled) timer = window.setTimeout(() => void poll(), locked || live ? 5_000 : 30_000);
    };
    void poll();
    return () => { cancelled = true; if (timer !== undefined) window.clearTimeout(timer); window.clearTimeout(retryTimerRef.current); };
  }, [load, live, locked]);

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

  const streamerPovOpen = streamerPovAllowed && searchParams.get("mode") === "streamer";
  const mediaLive = live && !locked;
  // One feed for the room: the overlay renders it and the room checks it against the status read above.
  // Streamer POV reads its own feed, so the room does not poll a second copy while it is open.
  const feedState = useLiveFeed(mediaLive && !streamerPovOpen);
  const orientation = useStreamOrientation(stageRef, mediaLive && !streamerPovOpen);
  const feedSaysOffAir = feedState.loaded && !feedState.feed.live;
  useEffect(() => {
    if (!feedState.locked) return;
    setLocked({ minTierRank: feedState.locked.minTierRank });
    setGraphics([]); setGraphicsTheme(null); setMotion(null); setPlaybackUrl(null); setCameraChannel(null); setLoadError("");
  }, [feedState.locked]);
  useEffect(() => {
    // The live session ended (or failed) while status still said live: re-read status now so the video, ON AIR badge
    // and overlay leave together, instead of the overlay vanishing up to 30 seconds before the player. Runs once per
    // transition, so a status read that still says live cannot loop.
    if (mediaLive && feedSaysOffAir) void load();
  }, [feedSaysOffAir, load, mediaLive]);
  // Graphics carry their server-side expiry; drop each one on time between status reads.
  useEffect(() => {
    const expiries = graphics.map((graphic) => Date.parse(graphic.expiresAt ?? "")).filter(Number.isFinite);
    if (!expiries.length) return;
    const timer = window.setTimeout(() => setGraphics((current) => current.filter((graphic) => !graphic.expiresAt || Date.parse(graphic.expiresAt) > Date.now())), Math.max(0, Math.min(...expiries) - Date.now()) + 50);
    return () => window.clearTimeout(timer);
  }, [graphics]);
  useEffect(() => {
    if (!mediaLive) { setViewerCount(null); return; }
    const randomHex = (length: number) => { let value = ""; while (value.length < length) value += Math.random().toString(16).slice(2); return value.slice(0, length); };
    const viewerIdRef = { current: typeof window.crypto?.randomUUID === "function" ? window.crypto.randomUUID() : `${randomHex(8)}-${randomHex(4)}-${randomHex(4)}-${randomHex(4)}-${randomHex(12)}` };
    let leaving = false;
    let heartbeatTimer: number | undefined;
    let heartbeatInFlight: Promise<void> | null = null;
    const heartbeat = (isLeaving = false) => {
      if (isLeaving && leaving) return heartbeatInFlight ?? Promise.resolve();
      if (!isLeaving && (leaving || heartbeatInFlight)) return heartbeatInFlight ?? Promise.resolve();
      if (isLeaving) leaving = true;
      const controller = new AbortController();
      const abortTimer = window.setTimeout(() => controller.abort(), 5_000);
      const request = fetch("/api/live/presence", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ viewerId: viewerIdRef.current, leaving: isLeaving }), keepalive: isLeaving, cache: "no-store", signal: controller.signal })
        .then(async (response) => { if (!response.ok) return; const body = await response.json() as { viewers?: unknown }; if (!isLeaving && typeof body.viewers === "number") setViewerCount(body.viewers); })
        .catch(() => undefined)
        .finally(() => {
          window.clearTimeout(abortTimer);
          heartbeatInFlight = null;
          if (!isLeaving && !leaving) heartbeatTimer = window.setTimeout(() => { void heartbeat(); }, 20_000);
        });
      heartbeatInFlight = request;
      return request;
    };
    void heartbeat();
    const leave = () => { void heartbeat(true); };
    window.addEventListener("pagehide", leave);
    return () => { if (heartbeatTimer !== undefined) window.clearTimeout(heartbeatTimer); window.removeEventListener("pagehide", leave); void heartbeat(true); };
  }, [mediaLive]);

  useEffect(() => {
    if (!mediaLive) { setGuests([]); setHostHandle(null); return; }
    let cancelled = false;
    let timer: number | undefined;
    let inFlight = false;
    const loadGuest = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      const controller = new AbortController();
      const abortTimer = window.setTimeout(() => controller.abort(), 5_000);
      try {
        const response = await fetch("/api/live/session", { cache: "no-store", signal: controller.signal });
        if (!response.ok || cancelled) return;
        const body = await response.json().catch(() => ({})) as { participants?: LiveGuestParticipant[] };
        const participants = body.participants ?? []; const host = participants.find((participant) => participant.role === "host");
        setHostHandle(host?.handle ?? null);
        setGuests(participants.filter((participant) => participant.role === "guest" && participant.status === "connected" && participant.mediaChannel));
      } catch {
        // A slow session read must not start another request or interrupt the camera player.
      } finally {
        window.clearTimeout(abortTimer);
        inFlight = false;
        if (!cancelled) timer = window.setTimeout(() => { void loadGuest(); }, 5_000);
      }
    };
    void loadGuest();
    return () => { cancelled = true; if (timer !== undefined) window.clearTimeout(timer); };
  }, [mediaLive]);

  const requestedCatalogId = Number(searchParams.get("catalog"));
  const queryCatalog = Number.isSafeInteger(requestedCatalogId) && requestedCatalogId > 0 ? catalogVideos.find((video) => video.id === requestedCatalogId) : undefined;
  const chosenCatalog = selectedCatalogId ? catalogVideos.find((video) => video.id === selectedCatalogId) : queryCatalog;
  // Off air, a replay link (?catalog=…) opens the replay page; anything else is the offline welcome.
  const replayRequested = selectedCatalogId !== null || (Number.isSafeInteger(requestedCatalogId) && requestedCatalogId > 0);
  const catalogVideo = !live && replayRequested ? chosenCatalog ?? catalogVideos.find((video) => video.featured) ?? catalogVideos[0] : undefined;
  const chooseCatalog = (id: number) => {
    setSelectedCatalogId(id); router.replace(`/live/stream?catalog=${encodeURIComponent(String(id))}`, { scroll: false });
    window.requestAnimationFrame(() => heroStageRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  /* Watch Now: the video on the page autoplays muted, so this starts it properly, from the beginning with sound.
     File and HLS players are unmuted here, inside the click, which is what lets the browser play sound; a YouTube
     embed is reloaded unmuted through `soundStart`. */
  const watchNow = (id: number) => {
    chooseCatalog(id);
    setSoundStart((count) => count + 1);
    heroStageRef.current?.querySelectorAll("video").forEach((video) => {
      video.muted = false;
      video.currentTime = 0;
      void video.play().catch(() => undefined);
    });
  };
  // Sound is for the video Watch Now was pressed on: another video starts muted again.
  const catalogVideoId = catalogVideo?.id;
  useEffect(() => { setSoundStart(0); }, [catalogVideoId]);
  const onReplayReady = useReplayView(catalogVideoId);
  // After every hook: the lock can change while the room is open, and React crashes if that changes the hook count.
  if (locked) return <SocietyLiveGateScreen minTierRank={locked.minTierRank} />;
  if (streamerPovOpen) return <StreamerPov live={live} playbackUrl={playbackUrl} cameraChannel={cameraChannel} viewerCount={viewerCount} graphics={graphics} graphicsTheme={graphicsTheme} motion={motion} onExit={() => router.replace("/live")} />;

  // Inside the tap, which is what lets the browser play sound on every video.
  const turnSoundOn = () => {
    stageRef.current?.querySelectorAll("video").forEach((video) => { if (video.srcObject) { video.muted = false; void video.play().catch(() => undefined); } });
    unlockCohostAudio();
    setSoundOn(true);
  };
  // Live players fill the video's frame edge to edge (immersive); the badges are a sibling layer, not a child of the player.
  const hostPlayer = live && cameraChannel
    ? <DirectCameraViewer channel={cameraChannel} framed={false} immersive onChannelUnavailable={load} onHealthChange={setHostHealth} soundOn={soundOn} onSoundOn={turnSoundOn} />
    : live && playbackUrl ? <HlsViewer url={playbackUrl} framed={false} immersive onHealthChange={setHostHealth} onSoundOn={turnSoundOn} /> : null;
  // Only a mounted host player reports health; with no player there is nothing to be reconnecting.
  const reconnecting = Boolean(hostPlayer) && hostHealth === "reconnecting";
  const graphicsNotice = graphics.length ? <GraphicsRenderer graphics={graphics} theme={graphicsTheme} /> : null;

  /* Live: one screen between the site header and navigation, the video on top and the goal and chat below it. On phones
     the video is the whole screen and the rest floats over it. */
  if (live) {
    const livePlayer = hostPlayer ? <GuestStage className={styles.liveGuestStage} host={hostPlayer} guests={guests.map((guest) => ({
      id: guest.id,
      label: guest.displayName || "Guest",
      player: <DirectCameraViewer channel={guest.mediaChannel!} guest framed={false} immersive soundOn={soundOn} onSoundOn={turnSoundOn} onChannelUnavailable={() => setGuests((current) => current.filter((item) => item.id !== guest.id))} />,
    }))} /> : null;
    const split = Boolean(hostPlayer && guests.length);
    // One stream is always shown whole, over a blurred copy of itself where its shape leaves space; only upright
    // phone streams fill a phone.
    const video = <>
      <div className={frameStyles.canvas} ref={pictureRef} data-orientation={split ? "split" : "landscape"} data-picture={split ? undefined : orientation}>
        <StreamBackdrop containerRef={stageRef} className={frameStyles.backdrop} />
        <div className={`${styles.liveVideo} ${frameStyles.video}`}>
          {livePlayer ?? <div className={styles.liveWaiting} role="status"><strong>{loadError ? "Live video unavailable" : "Connecting to the live video…"}</strong>{loadError ? <span>{loadError}</span> : null}</div>}
        </div>
      </div>
      {graphics.length || hasMotion(motion) ? <GraphicsRenderer graphics={graphics} theme={graphicsTheme} motion={motion} soundOn={soundOn} phoneCompact className={split ? `${styles.hostGraphics} ${guests.length === 2 ? styles.twoGuests : ""}` : orientation === "landscape" ? styles.pictureGraphics : ""} /> : null}
      {livePlayer && loadError ? <div className={styles.liveError} role="status">{loadError}</div> : null}
    </>;
    return <div className={styles.liveRoom}>
      <SiteHeader session={session} returnTo="/live/stream" brandLogo={BRAND_LOGO} accountInMenu />
      <main className={styles.liveMain} id="main" tabIndex={-1} aria-labelledby="live-title">
        <LiveOverlay feedState={feedState} stageRef={stageRef} pictureRef={pictureRef} video={video} shape={split ? "split" : orientation} creatorHandle={hostHandle} fallbackName={state?.headliner || state?.title || "SIR. NETWORK"} viewerCount={viewerCount} reconnecting={reconnecting} picture={hostPlayer ? hostHealth : null} owner={owner} checkoutReturn={checkoutReturn} />
      </main>
      <SiteNav active="live" session={session} returnTo="/live/stream" />
    </div>;
  }

  if (!replayRequested) {
    if (state || initialLive === false) return <OfflineWelcome session={session} checkoutReturn={checkoutReturn} />;
    return <main className={styles.liveStage} id="main">
      <div className={styles.liveWaiting} role="status"><strong>{loadError ? "Live video unavailable" : "Connecting to the live video…"}</strong>{loadError ? <span>{loadError}</span> : null}</div>
    </main>;
  }

  // Off air: the replay page.
  const player = catalogVideo ? <CatalogVideoPlayer url={catalogVideo.playbackUrl} sourceType={catalogVideo.sourceType} title={catalogVideo.title} soundStart={soundStart} onPlaybackReady={onReplayReady} /> : null;
  const playing = Boolean(catalogVideo?.playbackUrl);
  const statusLabel = catalogVideo ? "CATALOG" : state ? "STANDBY" : loadError ? "UNAVAILABLE" : "CHECKING";
  const pageTitle = catalogVideo?.title || "The live room";

  return <div className={styles.page}>
    <a className={styles.skip} href="#live-stage">Skip to live stage</a>
    <main className={styles.wrap} id="main" tabIndex={-1}>
      <section id="live" className={styles.shell} aria-labelledby="live-title">
        <div className={styles.liveChrome}>
          <Link className={styles.backButton} href="/" aria-label="Back to SIR. NETWORK home">←</Link>
          <div className={styles.identity}><span className={styles.eyebrow}>SIR. NETWORK / LIVE HUB</span><h1 className={styles.heading} id="live-title">{pageTitle}<span className="sir-dot">.</span></h1><p className={styles.copy}>{state?.headliner ? `${state.headliner} · ` : ""}{catalogVideo ? "Off air right now. Enjoy a replay until the next broadcast." : "Browse the Live Hub catalog while the broadcast is standing by."}</p></div>
          <div className={styles.chromeActions}><span className={styles.status} role="status">{statusLabel}</span>{owner ? <Link className={styles.ownerLink} href="/live/stream?mode=streamer">Streamer POV</Link> : null}</div>
        </div>
        {checkoutReturn ? <p className={`${styles.checkoutNotice} ${checkoutReturn.tone === "error" ? styles.checkoutError : ""}`} role="status">{checkoutReturn.message}</p> : null}
        <div className={styles.layout}>
          <section className={styles.panel} id="live-stage">
            <div ref={heroStageRef} className={styles.playerViewport}>
              {player || <div className={styles.playerShell}><div className={styles.stageMessage}><div><strong>{catalogVideos.length ? "Choose a Live Hub video." : "Live is happening here."}</strong><span>{loadError || (state ? "No active catalog video is configured." : "Checking live state…")}</span><Link className={styles.hubAction} href="/live">Open Live Hub</Link></div></div></div>}
              {graphicsNotice}
              {!playing && loadError ? <div className={styles.errorNotice} role="status">{loadError}</div> : null}
            </div>
            {catalogVideo ? <div className={styles.heroMeta}><div><span className={styles.eyebrow}>{catalogVideo.category}{catalogVideo.durationLabel ? ` · ${catalogVideo.durationLabel}` : ""}</span><h2>{catalogVideo.title}</h2><VideoDescription key={catalogVideo.id} text={catalogVideo.description || "A Live Hub selection from SIR. NETWORK."} /></div><button className="sir-btn sir-btn-lime" type="button" onClick={() => watchNow(catalogVideo.id)}>Watch Now ↗</button></div> : null}
          </section>
        </div>
        <section className={styles.hubPrompt} aria-label="Live Hub">
          <div><span className={styles.eyebrow}>LIVE HUB / REPLAYS</span><h2>Previous streams, organized for anytime viewing<span className="sir-dot">.</span></h2><p>Browse the replay dashboard for prior broadcasts, then come back here when the city goes live.</p></div>
          <Link className={styles.hubAction} href="/live">Browse Live Hub</Link>
        </section>
      </section>
    </main>
  </div>;
}
