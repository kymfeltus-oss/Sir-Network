"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { CalendarDays, Clapperboard, Clock, Database, ExternalLink, Info, Loader2, Play, Radio, RefreshCw, Square, TriangleAlert, UserRound } from "lucide-react";
import {
  decodeGraphicsPresetMetadata,
  formatGraphicsTypeLabel,
  normalizeGraphicsPreset,
  type OwnerGraphicsPreset,
  type OwnerGraphicsTheme,
} from "@/lib/owner/graphics-data-plane";
import type { OwnerAudioTelemetry } from "@/lib/owner/audio-contracts";
import DirectCameraViewer from "@/app/live/players/DirectCameraViewer";
import HlsViewer from "@/app/live/players/HlsViewer";
import GraphicsRenderer from "@/components/graphics/GraphicsRenderer";
import LiveEngagement from "./LiveEngagement";
import { useLiveMonitor, type LiveMonitor } from "./useLiveMonitor";
import GoLiveConfirm from "./GoLiveConfirm";
import styles from "./ProductionDashboard.module.css";

type ApiPresetResponse = {
  success: boolean;
  presets?: OwnerGraphicsPreset[];
  preset?: OwnerGraphicsPreset;
  clearedCount?: number;
  error?: string;
  message?: string;
};

type ApiThemeResponse = {
  success: boolean;
  theme?: OwnerGraphicsTheme | null;
  error?: string;
};

type RuntimeTimer = {
  startedAt: number;
  durationSeconds: number;
};

type BroadcastResponse = {
  blocked?: boolean;
  ok?: boolean;
  message?: string;
  error?: string;
};

type ShowSetupResponse = {
  ok?: boolean;
  state?: {
    showTitle?: string;
    presenterName?: string;
    targetDateTime?: string;
  };
  message?: string;
  error?: string;
};

type AudioMixStateResponse = {
  ok?: boolean;
  success?: boolean;
  telemetry?: OwnerAudioTelemetry;
  error?: string;
};

const DB_STEPS = [0, -12, -24, -36, -48, -60];

function sortPresets(presets: OwnerGraphicsPreset[]) {
  return [...presets].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

function mergePreset(current: OwnerGraphicsPreset[], nextPreset: OwnerGraphicsPreset) {
  const exists = current.some((preset) => preset.id === nextPreset.id);
  if (!exists) return sortPresets([nextPreset, ...current]);
  return sortPresets(current.map((preset) => (preset.id === nextPreset.id ? nextPreset : preset)));
}

function removePreset(current: OwnerGraphicsPreset[], id: string) {
  return current.filter((preset) => preset.id !== id);
}

function getCountdownParts(totalSeconds: number) {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(safeSeconds / 86_400);
  const hours = Math.floor((safeSeconds % 86_400) / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;
  return {
    days,
    hours,
    minutes,
    seconds,
  };
}

function secondsUntilTarget(targetIso: string | null, nowMs: number) {
  if (!targetIso) return 0;
  const targetMs = new Date(targetIso).getTime();
  if (!Number.isFinite(targetMs)) return 0;
  return Math.max(0, Math.floor((targetMs - nowMs) / 1000));
}

function formatCockpitEventDate(targetIso: string | null) {
  if (!targetIso) return "Not scheduled";
  const date = new Date(targetIso);
  if (Number.isNaN(date.getTime())) return "Schedule unavailable";

  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
}

function scrubCockpitBranding(value: string | null | undefined) {
  return String(value || "")
    .replace(/300[\s_-]*awakening/gi, "")
    .replace(/sir\.?\s*network/gi, "")
    .replace(/culture\s+in\s+motion/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function safeCockpitImageUrl(value: string | null | undefined) {
  const trimmed = String(value || "").trim();
  return /300[\s_-]*awakening/i.test(trimmed) ? null : trimmed || null;
}

function formatDuration(totalSeconds: number) {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;
  return `${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
}

const METER_SEGMENTS = 20;
const CONFIRM_STOP_MS = 6_000;
/** A second press this soon is a double click, not an answer. */
const DOUBLE_CLICK_MS = 500;

function Meter({ label, levelDb }: { label: string; levelDb: number | null }) {
  const lit = levelDb == null ? 0 : Math.max(0, Math.min(METER_SEGMENTS, Math.round(((60 + levelDb) / 60) * METER_SEGMENTS)));
  return (
    <div className={styles.meter}>
      <h4>{label}</h4>
      <div className={styles.scale} aria-hidden="true">{DB_STEPS.map((step) => <span key={step}>{step}</span>)}</div>
      <div className={styles.rail} aria-hidden="true">
        {Array.from({ length: METER_SEGMENTS }, (_, index) => <span key={index} data-on={index < lit ? (index >= 17 ? "hot" : index >= 13 ? "warn" : "ok") : undefined} />)}
      </div>
      <p>{levelDb == null ? "No signal" : `${levelDb.toFixed(1)} dB`}</p>
    </div>
  );
}

/** The levels come from vMix's master output (app/api/owner/audio/mix-state). */
function AudioMonitorPanel({ telemetry, loading, error, onRefresh }: { telemetry: OwnerAudioTelemetry | null; loading: boolean; error: string | null; onRefresh: () => void }) {
  const status = loading ? "loading" : error ? "offline" : telemetry?.mediaNodeStatus ?? "offline";
  const text = { loading: "Checking vMix…", online: "vMix connected", degraded: "vMix not responding", offline: "vMix offline" }[status];
  return (
    <section className={styles.card} aria-labelledby="audio-monitor-title">
      <div className={styles.cardHead}>
        <h3 id="audio-monitor-title">Audio Monitor</h3>
        <button type="button" className={styles.icon} disabled={loading} onClick={onRefresh} aria-label="Refresh audio levels"><RefreshCw className={loading ? styles.spin : undefined} aria-hidden="true" /></button>
      </div>
      <p className={styles.source} data-status={status}>{text}<span className={styles.tag}>Monitor only</span></p>
      <div className={styles.meters}>
        <Meter label="LEFT" levelDb={telemetry?.tracks[0]?.levelDb ?? null} />
        <Meter label="RIGHT" levelDb={telemetry?.tracks[1]?.levelDb ?? null} />
      </div>
      {status !== "online" && (error || telemetry?.mediaNodeDetail) ? <details className={styles.detail}><summary>Why?</summary>{error || telemetry?.mediaNodeDetail}</details> : null}
    </section>
  );
}

const COUNTDOWN_STEPS = [{ label: "+1m", offset: 60 }, { label: "+5m", offset: 300 }, { label: "-1m", offset: -60 }, { label: "-5m", offset: -300 }];

function CountdownPanel({ seconds, eventName, presenterName, targetDateTime, loading, pending, onAdjust }: { seconds: number; eventName: string; presenterName: string; targetDateTime: string | null; loading: boolean; pending: boolean; onAdjust: (offsetSeconds: number) => void }) {
  const parts = getCountdownParts(seconds);
  return (
    <section className={styles.card} aria-labelledby="event-countdown-title">
      <div className={styles.cardHead}><h3 id="event-countdown-title">Event Countdown</h3><Link href="/owner/countdown">Edit</Link></div>
      <div className={styles.countdown}>
        <ul>
          <li><Clapperboard aria-hidden="true" />{eventName || "No event name"}</li>
          <li><UserRound aria-hidden="true" />{presenterName || "No presenter"}</li>
          <li><CalendarDays aria-hidden="true" />{formatCockpitEventDate(targetDateTime)}</li>
        </ul>
        <div className={styles.clock} role="timer" aria-label="Time until the show">
          {([["DAYS", parts.days], ["HOURS", parts.hours], ["MINS", parts.minutes], ["SECS", parts.seconds]] as const).map(([label, value]) => (
            <div key={label}><b>{loading ? "--" : value.toString().padStart(2, "0")}</b><span>{label}</span></div>
          ))}
        </div>
        <div className={styles.adjust} role="group" aria-label="Adjust countdown">
          {COUNTDOWN_STEPS.map(({ label, offset }) => <button key={label} type="button" data-less={offset < 0} disabled={pending} onClick={() => onAdjust(offset)}>{label}</button>)}
        </div>
      </div>
    </section>
  );
}

function graphicBuilderLabel(preset: OwnerGraphicsPreset) {
  const metadata = decodeGraphicsPresetMetadata(preset);
  return metadata.builderKind === "SANCTUARY_VIDEO" ? "Sanctuary Video" : formatGraphicsTypeLabel(preset.type);
}

/** The active graphics, drawn as wide as the window and scaled down to this screen. Their text is sized from the
    window's width, so drawn straight into the smaller screen it would come out larger than viewers see it. */
function ScaledGraphics({ graphics, theme }: { graphics: ReturnType<typeof normalizeGraphicsPreset>[]; theme: OwnerGraphicsTheme | null }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const measure = () => setScale(box.clientWidth / window.innerWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    window.addEventListener("resize", measure);
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
  }, []);
  return <div ref={boxRef} className={styles.overlay}>{scale ? <div style={{ transform: `scale(${scale})`, width: `${100 / scale}%`, height: `${100 / scale}%` }}><GraphicsRenderer graphics={graphics} theme={theme} /></div> : null}</div>;
}

/** What viewers see: the live picture with the active graphics over it. */
function ProgramScreen({ monitor, activePresets, theme }: { monitor: LiveMonitor; activePresets: OwnerGraphicsPreset[]; theme: OwnerGraphicsTheme | null }) {
  const graphics = activePresets.map(normalizeGraphicsPreset);
  const feed = !monitor.live ? null
    : monitor.cameraChannel ? <DirectCameraViewer channel={monitor.cameraChannel} framed={false} immersive />
      : monitor.playbackUrl ? <HlsViewer url={monitor.playbackUrl} framed={false} immersive /> : null;
  return (
    <div className={styles.program} data-live={monitor.live}>
      {/* Picture only: inert keeps the player's own unmute button from echoing the show into the host's microphone. */}
      {feed ? <div className={styles.feed} inert aria-label="Live picture">{feed}</div> : null}
      {feed || graphics.length ? null : <p className={styles.empty}>{monitor.live ? "Waiting for video" : "Off air. No live graphics."}</p>}
      <ScaledGraphics graphics={graphics} theme={theme} />
      <div className={styles.safe} aria-hidden="true" />
    </div>
  );
}

/** Going live while off air; stopping, in two steps and away from those buttons, once there is something to stop. */
/** Takes everything off the stream on the second tap, within a few seconds of the first. */
function ClearAllButton({ clearing, onClear }: { clearing: boolean; onClear: () => void }) {
  const [askedAt, setAskedAt] = useState(0);
  useEffect(() => {
    if (!askedAt) return;
    const timer = window.setTimeout(() => setAskedAt(0), CONFIRM_STOP_MS);
    return () => window.clearTimeout(timer);
  }, [askedAt]);
  const press = () => {
    if (!askedAt) { setAskedAt(Date.now()); return; }
    if (Date.now() - askedAt < DOUBLE_CLICK_MS) return;
    setAskedAt(0);
    onClear();
  };
  return <button type="button" className={styles.clear} data-confirm={askedAt > 0} disabled={clearing} onClick={press}>{clearing ? <Loader2 className={styles.spin} aria-hidden="true" /> : <TriangleAlert aria-hidden="true" />}<span aria-live="polite">{askedAt ? "Tap again to clear all" : "Clear All Graphics"}</span></button>;
}

function StreamControls({ monitor, unknown, pending, message, error, onGoLive, onGoLiveCamera, onStop }: { monitor: LiveMonitor; unknown: boolean; pending: boolean; message: string | null; error: string | null; onGoLive: () => void; onGoLiveCamera: () => void; onStop: () => void }) {
  const [confirming, setConfirming] = useState(false);
  /** Which Go Live button was pressed; the show starts once the question is answered. */
  const [starting, setStarting] = useState<"external_hls" | "browser_camera" | null>(null);
  useEffect(() => {
    if (!confirming) return;
    const timer = window.setTimeout(() => setConfirming(false), CONFIRM_STOP_MS);
    return () => window.clearTimeout(timer);
  }, [confirming]);
  // A show that is starting, or a monitor that cannot be read, must never leave the host without a way to stop.
  const canStop = monitor.live || Boolean(monitor.sessionId) || unknown;

  return (
    <>
      {monitor.live ? null : starting ? (
        <GoLiveConfirm camera={starting === "browser_camera"} onCancel={() => setStarting(null)} onConfirm={() => { setStarting(null); (starting === "browser_camera" ? onGoLiveCamera : onGoLive)(); }} />
      ) : (
        <div className={styles.go}>
          <button type="button" className={styles.goLive} disabled={pending} onClick={() => setStarting("external_hls")}>{pending ? <Loader2 className={styles.spin} aria-hidden="true" /> : <Play fill="currentColor" aria-hidden="true" />}GO LIVE</button>
          <button type="button" className={styles.goCamera} disabled={pending} onClick={() => setStarting("browser_camera")}><Radio aria-hidden="true" />GO LIVE CAMERA</button>
        </div>
      )}
      {canStop ? (
        <div className={styles.stop}>
          {/* Keep streaming takes the exact place of the first button at every width, so a double click cannot end the show. */}
          {confirming ? <button key="keep" type="button" className={styles.keep} onClick={() => setConfirming(false)}>KEEP STREAMING</button>
            : <button key="stop" type="button" disabled={pending} onClick={() => setConfirming(true)}><Square aria-hidden="true" />STOP STREAMING</button>}
          {confirming ? <button type="button" data-confirm="true" disabled={pending} onClick={() => { setConfirming(false); onStop(); }}><Square aria-hidden="true" />YES, STOP</button> : null}
          {confirming ? <p role="alert">End the broadcast for everyone watching?</p> : null}
        </div>
      ) : null}
      <p className={styles.streamNote} data-error={Boolean(error)} role="status">{error || message}</p>
      <div className={styles.streamLinks}>
        {monitor.live ? null : <Link href="/owner/control#live-alerts"><Info aria-hidden="true" />Review alert settings before going live</Link>}
        <a href="#restream-destinations"><ExternalLink aria-hidden="true" />Restream destinations</a>
      </div>
    </>
  );
}

function GraphicThumbnail({ preset }: { preset: OwnerGraphicsPreset }) {
  const metadata = decodeGraphicsPresetMetadata(preset);
  const imageUrl = safeCockpitImageUrl(metadata.imageUrl);
  const isTicker = preset.type === "TICKER";
  const isSlate = preset.type === "SLATE";
  const isSanctuaryVideo = metadata.builderKind === "SANCTUARY_VIDEO";

  return (
    <div
      className={`relative h-full min-h-10 overflow-hidden rounded border border-white/10 bg-black ${
        isTicker ? "bg-gradient-to-r from-orange-950 via-black to-orange-900" : ""
      }`}
    >
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_10%,rgba(138,46,255,0.42),transparent_42%),linear-gradient(180deg,#100c35_0%,#05050a_100%)]" />
      {isSanctuaryVideo ? (
        metadata.mediaUrl ? (
          <video src={metadata.mediaUrl} className="absolute inset-0 h-full w-full object-cover opacity-85" muted playsInline />
        ) : (
          <div className="absolute inset-1 grid place-items-center rounded bg-cyan-950 text-center font-ui text-[0.42rem] font-black uppercase leading-none text-cyan-100">
            VIDEO
          </div>
        )
      ) : isSlate ? (
        <div className="absolute inset-1 grid place-items-center rounded bg-[#100d2e] text-center font-ui text-[0.42rem] font-black uppercase leading-none text-white">
          STARTING SOON
        </div>
      ) : isTicker ? (
        <div className="absolute inset-x-1 bottom-1 h-2 rounded-sm bg-orange-500/80" />
      ) : (
        <div className="absolute inset-x-1 bottom-1 h-3 skew-x-[-18deg] border-l-2 border-[#00a8ff] border-r-2 border-[#ff2faf] bg-black/80" />
      )}
      <span className="absolute left-1 top-1 max-w-[86%] truncate font-ui text-[0.38rem] font-black uppercase text-white">
        {scrubCockpitBranding(preset.content_primary)}
      </span>
      {imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={imageUrl} alt="" className="absolute right-1 top-1 max-h-4 max-w-[38%] object-contain" />
      ) : null}
    </div>
  );
}

type QuickGraphicsSwitch = {
  id: string;
  label: string;
  hint: string;
  preset: OwnerGraphicsPreset | null;
};

function isFullscreenPreset(preset: OwnerGraphicsPreset) {
  const metadata = decodeGraphicsPresetMetadata(preset);
  return metadata.positionAnchor === "FULLSCREEN" || metadata.layoutMode === "fullscreen";
}

function isVideoPreset(preset: OwnerGraphicsPreset) {
  const metadata = decodeGraphicsPresetMetadata(preset);
  return metadata.builderKind === "SANCTUARY_VIDEO" || metadata.layoutMode === "sanctuary_video";
}

function buildQuickGraphicsSwitches(presets: OwnerGraphicsPreset[]): QuickGraphicsSwitch[] {
  return [
    {
      id: "fullscreen",
      label: "Full Screen",
      hint: "Latest slate or full-screen graphic",
      preset: presets.find((preset) => !isVideoPreset(preset) && isFullscreenPreset(preset)) ?? null,
    },
    {
      id: "video",
      label: "Video",
      hint: "Sanctuary / roll-in playback",
      preset: presets.find((preset) => isVideoPreset(preset)) ?? null,
    },
    {
      id: "lower-third",
      label: "Lower Third",
      hint: "Speaker ID overlay",
      preset: presets.find((preset) => preset.type === "LOWER_THIRD") ?? null,
    },
    {
      id: "offering",
      label: "Offering",
      hint: "Giving prompt",
      preset: presets.find((preset) => preset.type === "OFFERING") ?? null,
    },
    {
      id: "ticker",
      label: "Ticker",
      hint: "Bottom crawl",
      preset: presets.find((preset) => preset.type === "TICKER") ?? null,
    },
  ];
}

function GraphicsRow({ preset, timer, now, mutating, clearing, onToggle }: { preset: OwnerGraphicsPreset; timer: RuntimeTimer | undefined; now: number; mutating: boolean; clearing: boolean; onToggle: (preset: OwnerGraphicsPreset, nextActive: boolean) => void }) {
  const metadata = decodeGraphicsPresetMetadata(preset);
  const live = preset.is_active_on_stream;
  const duration = preset.duration_seconds ?? 0;
  const remaining = timer ? Math.max(0, timer.durationSeconds - (now - timer.startedAt) / 1000) : duration;
  const name = scrubCockpitBranding(preset.content_primary) || graphicBuilderLabel(preset);
  return (
    <li>
      <div className={styles.thumb}><GraphicThumbnail preset={preset} /></div>
      <div className={styles.about}>
        <strong title={name}>{name}</strong>
        <span>{scrubCockpitBranding(metadata.secondaryText) || graphicBuilderLabel(preset)}</span>
        <time><Clock aria-hidden="true" />{duration > 0 ? formatDuration(Math.ceil(remaining)) : "Until removed"}</time>
      </div>
      <button type="button" className={styles.show} data-live={live} disabled={mutating || clearing} onClick={() => onToggle(preset, !live)} aria-label={`${live ? "Remove" : "Display"} ${name}`}>
        {mutating ? "Saving…" : live ? "Remove" : "Display now"}
      </button>
      {live && timer ? <div className={styles.remaining}><span style={{ width: `${Math.min(100, (remaining / timer.durationSeconds) * 100)}%` }} /></div> : null}
    </li>
  );
}

function GraphicsPanel({ presets, loading, runtimeTimers, now, mutatingId, clearing, onRefresh, onToggle }: { presets: OwnerGraphicsPreset[]; loading: boolean; runtimeTimers: Record<string, RuntimeTimer>; now: number; mutatingId: string | null; clearing: boolean; onRefresh: () => void; onToggle: (preset: OwnerGraphicsPreset, nextActive: boolean) => void }) {
  const switches = useMemo(() => buildQuickGraphicsSwitches(presets), [presets]);
  return (
    <section className={`${styles.card} ${styles.graphics}`} aria-labelledby="graphics-playback-title">
      <div className={styles.cardHead}>
        <h3 id="graphics-playback-title">Graphics Playback</h3>
        <button type="button" className={styles.icon} disabled={loading} onClick={onRefresh} aria-label="Refresh graphics"><RefreshCw className={loading ? styles.spin : undefined} aria-hidden="true" /></button>
      </div>
      <div className={styles.switches} role="group" aria-label="Quick switches">
        {switches.map(({ id, label, hint, preset }) => {
          const live = Boolean(preset?.is_active_on_stream);
          return <button key={id} type="button" aria-pressed={live} disabled={!preset || clearing || mutatingId === preset.id} title={preset ? scrubCockpitBranding(preset.content_primary) : `None made yet: ${hint}`} onClick={() => { if (preset) onToggle(preset, !live); }}>{label}<i>{live ? "ON" : "OFF"}</i></button>;
        })}
      </div>
      {presets.length ? (
        <ul className={styles.queue}>
          {presets.map((preset) => <GraphicsRow key={preset.id} preset={preset} timer={runtimeTimers[preset.id]} now={now} mutating={mutatingId === preset.id} clearing={clearing} onToggle={onToggle} />)}
        </ul>
      ) : <p className={styles.none}>{loading ? "Loading graphics…" : <>No graphics yet. Make them in the <Link href="/owner/graphics">Graphics Studio</Link>.</>}</p>}
    </section>
  );
}

/** The Production Dashboard: the live picture with its graphics, going live, graphics playback, audio, the countdown
    and the audience. `children` follow below it. */
export default function ProductionCockpitClient({ children }: { children?: ReactNode }) {
  const { monitor, loaded: monitorLoaded, error: monitorError, refresh: refreshMonitor, changeGoal } = useLiveMonitor();
  const [presets, setPresets] = useState<OwnerGraphicsPreset[]>([]);
  const [graphicsTheme, setGraphicsTheme] = useState<OwnerGraphicsTheme | null>(null);
  const [runtimeTimers, setRuntimeTimers] = useState<Record<string, RuntimeTimer>>({});
  const [now, setNow] = useState(() => Date.now());
  const [countdownTargetIso, setCountdownTargetIso] = useState<string | null>(null);
  const [countdownEventName, setCountdownEventName] = useState("");
  const [countdownPresenterName, setCountdownPresenterName] = useState("");
  const [graphicsLoading, setGraphicsLoading] = useState(true);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [countdownPending, setCountdownPending] = useState(false);
  const [broadcastPending, setBroadcastPending] = useState(false);
  const [setupLoading, setSetupLoading] = useState(true);
  const [audioTelemetry, setAudioTelemetry] = useState<OwnerAudioTelemetry | null>(null);
  const [audioLoading, setAudioLoading] = useState(true);
  const [audioError, setAudioError] = useState<string | null>(null);
  /** A failed read of the graphics, which the next read clears, apart from a failed command, which stays readable. */
  const [syncError, setSyncError] = useState<string | null>(null);
  const [graphicsError, setGraphicsError] = useState<string | null>(null);
  const [graphicsSuccess, setGraphicsSuccess] = useState<string | null>(null);
  const [broadcastError, setBroadcastError] = useState<string | null>(null);
  const [broadcastMessage, setBroadcastMessage] = useState<string | null>(null);
  const [systemSynced, setSystemSynced] = useState(false);
  const autoClearedIds = useRef<Set<string>>(new Set());

  const activeGraphics = useMemo(
    () => presets.filter((preset) => preset.is_active_on_stream),
    [presets],
  );

  const loadAudioTelemetry = useCallback(async (silent = false) => {
    if (!silent) setAudioLoading(true);
    setAudioError(null);

    try {
      const response = await fetch("/api/owner/audio/mix-state", {
        credentials: "include",
        cache: "no-store",
      });
      const json = (await response.json()) as AudioMixStateResponse;

      if (!response.ok || json.ok === false || json.success === false || !json.telemetry) {
        throw new Error(json.error || "Unable to load audio telemetry.");
      }

      setAudioTelemetry(json.telemetry);
    } catch (audioLoadError) {
      setAudioError(audioLoadError instanceof Error ? audioLoadError.message : "Unable to load audio telemetry.");
    } finally {
      if (!silent) setAudioLoading(false);
    }
  }, []);
  const countdownSeconds = useMemo(
    () => secondsUntilTarget(countdownTargetIso, now),
    [countdownTargetIso, now],
  );

  const loadShowSetup = useCallback(async () => {
    setSetupLoading(true);

    try {
      const response = await fetch("/api/owner/show-setup", {
        credentials: "include",
        cache: "no-store",
      });
      const json = (await response.json()) as ShowSetupResponse;

      if (!response.ok || !json.state) {
        throw new Error(json.error || "Unable to load show setup.");
      }

      setCountdownEventName(scrubCockpitBranding(json.state.showTitle));
      setCountdownPresenterName(scrubCockpitBranding(json.state.presenterName));
      setCountdownTargetIso(json.state.targetDateTime || null);
    } catch (setupError) {
      setGraphicsError(setupError instanceof Error ? setupError.message : "Unable to load show setup.");
    } finally {
      setSetupLoading(false);
    }
  }, []);

  const loadGraphics = useCallback(async (silent = false) => {
    if (!silent) setGraphicsLoading(true);

    try {
      const [presetResponse, themeResponse] = await Promise.all([
        fetch("/api/owner/graphics/presets", { cache: "no-store" }),
        fetch("/api/owner/graphics/theme", { cache: "no-store" }),
      ]);
      const presetJson = (await presetResponse.json()) as ApiPresetResponse;
      const themeJson = (await themeResponse.json()) as ApiThemeResponse;

      if (!presetResponse.ok || !presetJson.success) {
        throw new Error(presetJson.error || "Unable to load graphics cockpit.");
      }
      if (!themeResponse.ok || !themeJson.success) {
        throw new Error(themeJson.error || "Unable to load graphics theme.");
      }

      setPresets(sortPresets(presetJson.presets ?? []));
      setGraphicsTheme(themeJson.theme ?? null);
      setSystemSynced(true);
      setSyncError(null);
    } catch (loadError) {
      setSystemSynced(false);
      setSyncError(loadError instanceof Error ? loadError.message : "Unable to load graphics cockpit.");
    } finally {
      setGraphicsLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadGraphics(), 0);
    return () => window.clearTimeout(timer);
  }, [loadGraphics]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadShowSetup(), 0);
    return () => window.clearTimeout(timer);
  }, [loadShowSetup]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadAudioTelemetry(), 0);
    const interval = window.setInterval(() => void loadAudioTelemetry(true), 4_000);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
    };
  }, [loadAudioTelemetry]);

  // SIR's persistence layer is polled through the authenticated API. The
  // standalone source uses Supabase Realtime; this app has no Supabase
  // dependency, so the existing four-second database refresh remains the
  // source of truth without fabricating local state.
  useEffect(() => {
    const interval = window.setInterval(() => void loadGraphics(true), 4_000);
    return () => window.clearInterval(interval);
  }, [loadGraphics]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  const togglePreset = useCallback(
    async (preset: OwnerGraphicsPreset, nextActive: boolean, triggeredByTimer = false) => {
      setMutatingId(triggeredByTimer ? null : preset.id);
      setGraphicsError(null);
      if (!triggeredByTimer) setGraphicsSuccess(null);

      try {
        const response = await fetch("/api/owner/graphics/presets", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: preset.id, isActiveOnStream: nextActive }),
        });
        const json = (await response.json()) as ApiPresetResponse;

        if (!response.ok || !json.success || !json.preset) {
          throw new Error(json.error || "Unable to update graphic state.");
        }

        setPresets((current) => mergePreset(current, json.preset as OwnerGraphicsPreset));

        if (nextActive) {
          const durationSeconds = preset.duration_seconds ?? 0;
          autoClearedIds.current.delete(preset.id);

          if (durationSeconds > 0) {
            setRuntimeTimers((current) => ({
              ...current,
              [preset.id]: { startedAt: Date.now(), durationSeconds },
            }));
          } else {
            setRuntimeTimers((current) => {
              const next = { ...current };
              delete next[preset.id];
              return next;
            });
          }
        } else {
          setRuntimeTimers((current) => {
            const next = { ...current };
            delete next[preset.id];
            return next;
          });
        }

        if (!triggeredByTimer) {
          setGraphicsSuccess(
            nextActive
              ? `${preset.content_primary} is now live on stream.`
              : `${preset.content_primary} removed from stream.`,
          );
        }
      } catch (toggleError) {
        setGraphicsError(toggleError instanceof Error ? toggleError.message : "Unable to update graphic state.");
      } finally {
        setMutatingId(null);
      }
    },
    [],
  );

  useEffect(() => {
    presets.forEach((preset) => {
      const timer = runtimeTimers[preset.id];
      if (!preset.is_active_on_stream || !timer || autoClearedIds.current.has(preset.id)) return;

      const elapsedMs = now - timer.startedAt;
      if (elapsedMs >= timer.durationSeconds * 1000) {
        autoClearedIds.current.add(preset.id);
        void togglePreset(preset, false, true);
      }
    });
  }, [now, presets, runtimeTimers, togglePreset]);

  const clearAllGraphics = useCallback(async () => {
    setClearing(true);
    setGraphicsError(null);
    setGraphicsSuccess(null);

    try {
      const response = await fetch("/api/owner/graphics/presets", { method: "DELETE" });
      const json = (await response.json()) as ApiPresetResponse;

      if (!response.ok || !json.success) {
        throw new Error(json.error || "Unable to clear live graphics.");
      }

      setPresets((current) => current.map((preset) => ({ ...preset, is_active_on_stream: false })));
      setRuntimeTimers({});
      autoClearedIds.current.clear();
      setGraphicsSuccess(`Emergency clear complete. ${json.clearedCount ?? 0} graphic(s) removed.`);
    } catch (clearError) {
      setGraphicsError(clearError instanceof Error ? clearError.message : "Unable to clear live graphics.");
    } finally {
      setClearing(false);
    }
  }, []);

  const adjustCountdown = useCallback(async (offsetSeconds: number) => {
    setCountdownPending(true);
    setGraphicsError(null);

    try {
      const response = await fetch("/api/owner/countdown", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ offsetSeconds }),
      });
      const json = (await response.json()) as { ok?: boolean; error?: string; message?: string };

      if (!response.ok) {
        throw new Error(json.error || "Countdown adjustment failed.");
      }

      await loadShowSetup();
      setGraphicsSuccess(json.message || "Countdown adjusted.");
    } catch (countdownError) {
      setGraphicsError(countdownError instanceof Error ? countdownError.message : "Countdown adjustment failed.");
    } finally {
      setCountdownPending(false);
    }
  }, [loadShowSetup]);

  const sendBroadcastCommand = useCallback(async (endpoint: string, body?: unknown) => {
    setBroadcastPending(true);
    setBroadcastError(null);
    setBroadcastMessage("Sending broadcast command...");

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      const json = (await response.json()) as BroadcastResponse;

      if (!response.ok || json.ok === false) {
        throw new Error(json.message || json.error || `Broadcast command failed with HTTP ${response.status}.`);
      }

      setBroadcastMessage(json.message || "Broadcast command confirmed.");
      void refreshMonitor();
    } catch (commandError) {
      setBroadcastError(commandError instanceof Error ? commandError.message : "Broadcast command failed.");
      setBroadcastMessage(null);
    } finally {
      setBroadcastPending(false);
    }
  }, [refreshMonitor]);

  const runGoLiveWithPreflight = useCallback(async (mode: "external_hls" | "browser_camera") => {
    setBroadcastPending(true);
    setBroadcastError(null);
    setBroadcastMessage("Running broadcast preflight...");

    try {
      const preflightResponse = await fetch("/api/owner/broadcast/preflight", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      });
      const preflightJson = (await preflightResponse.json()) as BroadcastResponse;

      if (!preflightResponse.ok || preflightJson.blocked || preflightJson.ok === false) {
        throw new Error(
          preflightJson.message ||
            preflightJson.error ||
            `Broadcast preflight failed with HTTP ${preflightResponse.status}.`,
        );
      }

      setBroadcastMessage(
        mode === "browser_camera"
          ? "Camera preflight passed. Sending go-live command..."
          : "Preflight passed. Sending go-live command...",
      );

      const goLiveResponse = await fetch("/api/owner/broadcast/go-live", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, confirm: true }),
      });
      const goLiveJson = (await goLiveResponse.json()) as BroadcastResponse;

      if (!goLiveResponse.ok || goLiveJson.ok === false) {
        throw new Error(
          goLiveJson.message ||
            goLiveJson.error ||
            `Go-live command failed with HTTP ${goLiveResponse.status}.`,
        );
      }

      setBroadcastMessage(goLiveJson.message || "Go-live command confirmed.");
      void refreshMonitor();
    } catch (goLiveError) {
      setBroadcastError(goLiveError instanceof Error ? goLiveError.message : "Go-live command failed.");
      setBroadcastMessage(null);
    } finally {
      setBroadcastPending(false);
    }
  }, [refreshMonitor]);

  const error = graphicsError || syncError || monitorError;

  return (
    <>
      <header className={styles.head}>
        <h1>Production Dashboard</h1>
        <span className={styles.air} data-live={monitor.live}>{monitor.live ? "LIVE" : monitor.sessionId ? "STARTING" : monitorLoaded ? "OFF AIR" : "CHECKING…"}</span>
        <span className={styles.synced} data-synced={systemSynced}><Database aria-hidden="true" />{systemSynced ? "Database synced" : graphicsLoading ? "Connecting…" : "Database not synced"}</span>
      </header>

      <div className={styles.deckHead}>
        <h2>Production <span>Execution Deck</span></h2>
        {/* Beside the title rather than above the deck, where it would push the buttons down as it comes and goes. */}
        {error ? <p className={styles.message} data-error="true" role="alert">{error}</p> : graphicsSuccess ? <p className={styles.message} role="status">{graphicsSuccess}</p> : null}
        <ClearAllButton clearing={clearing} onClear={() => void clearAllGraphics()} />
      </div>

      <div className={styles.deck}>
        <section className={styles.card} aria-labelledby="program-title">
          <div className={styles.cardHead}><h3 id="program-title">Program Return · 16:9</h3></div>
          <div className={styles.programBody}>
            <ProgramScreen monitor={monitor} activePresets={activeGraphics} theme={graphicsTheme} />
            <StreamControls
              monitor={monitor}
              unknown={Boolean(monitorError)}
              pending={broadcastPending}
              message={broadcastMessage}
              error={broadcastError}
              onGoLive={() => void runGoLiveWithPreflight("external_hls")}
              onGoLiveCamera={() => void runGoLiveWithPreflight("browser_camera")}
              onStop={() => void sendBroadcastCommand("/api/owner/broadcast/end")}
            />
          </div>
        </section>

        <div className={styles.graphicsColumn}>
          <GraphicsPanel
            presets={presets}
            loading={graphicsLoading}
            runtimeTimers={runtimeTimers}
            now={now}
            mutatingId={mutatingId}
            clearing={clearing}
            onRefresh={() => void loadGraphics()}
            onToggle={(preset, nextActive) => void togglePreset(preset, nextActive)}
          />
        </div>

        <div className={styles.side}>
          <AudioMonitorPanel telemetry={audioTelemetry} loading={audioLoading} error={audioError} onRefresh={() => void loadAudioTelemetry()} />
          <CountdownPanel
            seconds={countdownSeconds}
            eventName={countdownEventName}
            presenterName={countdownPresenterName}
            targetDateTime={countdownTargetIso}
            loading={setupLoading}
            pending={countdownPending}
            onAdjust={(offset) => void adjustCountdown(offset)}
          />
        </div>
      </div>

      <LiveEngagement monitor={monitor} onChangeGoal={changeGoal} />
      {children ? <div className={styles.more}>{children}</div> : null}
    </>
  );
}
