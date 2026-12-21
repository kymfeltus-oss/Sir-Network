import { randomUUID } from "node:crypto";
import { dbAll, dbBool, dbGet, dbRun } from "@/lib/db";
import { ensureLiveState } from "@/lib/live/state";
import type { LiveStreamState } from "@/lib/live/types";
import {
  cleanGraphicsMediaUrl,
  normalizeDurationSeconds,
  normalizeGraphicsTheme,
  normalizePlacementAnchor,
  type OwnerGraphicsTheme,
} from "@/lib/owner/graphics-data-plane";

export type CountdownConfig = {
  id: string;
  headline: string;
  eyebrow: string;
  subtitle: string;
  start_time: string;
  end_time: string;
  schedule_timezone: string;
  status_label: string;
  cta_label_waiting: string;
  cta_label_live: string;
  helper_text: string;
  outro_headline: string;
  outro_subtitle: string;
  outro_status_label: string;
  hero_background_url: string;
  countdown_frame_url: string;
  waiting_pill_url: string;
  button_frame_url: string;
  is_active: boolean;
  updated_at: string;
};

export type GraphicPreset = {
  id: string;
  type: string;
  content_primary: string;
  content_secondary: string | null;
  is_active_on_stream: boolean;
  duration_seconds: number;
  expires_at: string | null;
  created_at: string;
};

export type GraphicsTheme = OwnerGraphicsTheme;

function bool(value: unknown) { return value === true || value === 1 || value === "1"; }

/* Postgres returns TIMESTAMPTZ as a Date and SQLite as ISO text; expiry comparisons need one ISO form. */
function isoOrNull(value: unknown) {
  if (value == null || value === "") return null;
  const time = value instanceof Date ? value.getTime() : Date.parse(String(value));
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

/* A graphic put on air with a duration expires on the server: setGraphicActive stamps expires_at, and every read of
   the production config first switches expired graphics off. Closing the Production Cockpit tab (whose timer also
   clears them) can therefore never leave a graphic stuck on air. A duration of 0 means on air until taken off. */
async function expireGraphics(now = new Date()) {
  await dbRun(
    "UPDATE owner_graphics_presets SET is_active_on_stream=?,expires_at=NULL WHERE is_active_on_stream=? AND expires_at IS NOT NULL AND expires_at<=?",
    [dbBool(false), dbBool(true), now.toISOString()],
  );
}

export function isGraphicOnAir(preset: Pick<GraphicPreset, "is_active_on_stream" | "expires_at">, now = Date.now()) {
  return preset.is_active_on_stream && (!preset.expires_at || Date.parse(preset.expires_at) > now);
}

function normalizeCountdown(row: Record<string, unknown> | null): CountdownConfig | null {
  if (!row) return null;
  return {
    id: String(row.id), headline: String(row.headline), eyebrow: String(row.eyebrow), subtitle: String(row.subtitle),
    start_time: String(row.start_time), end_time: String(row.end_time), schedule_timezone: String(row.schedule_timezone),
    status_label: String(row.status_label), cta_label_waiting: String(row.cta_label_waiting), cta_label_live: String(row.cta_label_live),
    helper_text: String(row.helper_text), outro_headline: String(row.outro_headline), outro_subtitle: String(row.outro_subtitle),
    outro_status_label: String(row.outro_status_label), hero_background_url: String(row.hero_background_url || ""),
    countdown_frame_url: String(row.countdown_frame_url || ""), waiting_pill_url: String(row.waiting_pill_url || ""),
    button_frame_url: String(row.button_frame_url || ""), is_active: bool(row.is_active), updated_at: String(row.updated_at),
  };
}

function normalizePreset(row: Record<string, unknown>): GraphicPreset {
  const rawDuration = row.duration_seconds == null ? 15 : Number(row.duration_seconds);
  return {
    id: String(row.id),
    type: String(row.type),
    content_primary: String(row.content_primary),
    content_secondary: row.content_secondary == null ? null : String(row.content_secondary),
    is_active_on_stream: bool(row.is_active_on_stream),
    duration_seconds: Number.isFinite(rawDuration) ? Math.max(0, Math.min(3600, Math.trunc(rawDuration))) : 0,
    expires_at: isoOrNull(row.expires_at),
    created_at: String(row.created_at),
  };
}

function normalizeTheme(row: Record<string, unknown> | null): GraphicsTheme | null {
  return row ? normalizeGraphicsTheme(row) : null;
}

export async function loadProductionConfig(existingState?: LiveStreamState, options: { expire?: boolean; includeGraphics?: boolean } = {}) {
  if (!existingState) await ensureLiveState();
  if (options.expire !== false) await expireGraphics();
  if (options.includeGraphics === false) {
    const countdownRow = await dbGet<Record<string, unknown>>("SELECT * FROM event_countdown_config WHERE id=?", ["current_event"]);
    return { countdown: normalizeCountdown(countdownRow), graphics: { presets: [], theme: null } };
  }
  const [countdownRow, presets, themeRow] = await Promise.all([
    dbGet<Record<string, unknown>>("SELECT * FROM event_countdown_config WHERE id=?", ["current_event"]),
    dbAll<Record<string, unknown>>("SELECT * FROM owner_graphics_presets ORDER BY created_at DESC LIMIT 100"),
    dbGet<Record<string, unknown>>("SELECT * FROM owner_graphics_global_theme WHERE id=?", ["current_event"]),
  ]);
  return { countdown: normalizeCountdown(countdownRow), graphics: { presets: presets.map(normalizePreset), theme: normalizeTheme(themeRow) } };
}

export async function saveCountdown(input: Record<string, unknown>, updatedBy: string): Promise<CountdownConfig> {
  await ensureLiveState();
  const required = ["headline", "eyebrow", "subtitle", "start_time", "end_time", "status_label", "cta_label_waiting", "cta_label_live", "helper_text"];
  if (required.some((key) => typeof input[key] !== "string" || !(input[key] as string).trim())) throw new Error("Countdown text and schedule fields are required.");
  const start = new Date(String(input.start_time));
  const end = new Date(String(input.end_time));
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) throw new Error("Countdown end time must be after start time.");
  const values = ["current_event", String(input.headline).trim(), String(input.eyebrow).trim(), String(input.subtitle).trim(), start.toISOString(), end.toISOString(), String(input.schedule_timezone || "America/Chicago"), String(input.status_label).trim(), String(input.cta_label_waiting).trim(), String(input.cta_label_live).trim(), String(input.helper_text).trim(), String(input.outro_headline || ""), String(input.outro_subtitle || ""), String(input.outro_status_label || ""), String(input.hero_background_url || ""), String(input.countdown_frame_url || ""), String(input.waiting_pill_url || ""), String(input.button_frame_url || ""), input.is_active === false ? 0 : 1, new Date().toISOString(), updatedBy];
  await dbRun(`INSERT INTO event_countdown_config(id,headline,eyebrow,subtitle,start_time,end_time,schedule_timezone,status_label,cta_label_waiting,cta_label_live,helper_text,outro_headline,outro_subtitle,outro_status_label,hero_background_url,countdown_frame_url,waiting_pill_url,button_frame_url,is_active,updated_at,updated_by)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET headline=excluded.headline,eyebrow=excluded.eyebrow,subtitle=excluded.subtitle,start_time=excluded.start_time,end_time=excluded.end_time,schedule_timezone=excluded.schedule_timezone,status_label=excluded.status_label,cta_label_waiting=excluded.cta_label_waiting,cta_label_live=excluded.cta_label_live,helper_text=excluded.helper_text,outro_headline=excluded.outro_headline,outro_subtitle=excluded.outro_subtitle,outro_status_label=excluded.outro_status_label,hero_background_url=excluded.hero_background_url,countdown_frame_url=excluded.countdown_frame_url,waiting_pill_url=excluded.waiting_pill_url,button_frame_url=excluded.button_frame_url,is_active=excluded.is_active,updated_at=excluded.updated_at,updated_by=excluded.updated_by`, values);
  const result = await loadProductionConfig();
  if (!result.countdown) throw new Error("Countdown configuration was not saved.");
  return result.countdown;
}

export async function setCountdownActive(active: boolean, updatedBy: string): Promise<CountdownConfig | null> {
  await ensureLiveState();
  await dbRun("UPDATE event_countdown_config SET is_active=?,updated_at=?,updated_by=? WHERE id=?", [active ? 1 : 0, new Date().toISOString(), updatedBy, "current_event"]);
  return (await loadProductionConfig()).countdown;
}

export async function resetCountdown(updatedBy: string): Promise<void> {
  await ensureLiveState();
  await dbRun("DELETE FROM event_countdown_config WHERE id=?", ["current_event"]);
  await dbRun("UPDATE live_stream_state SET updated_at=?,updated_by=? WHERE id=?", [new Date().toISOString(), updatedBy, "current_event"]);
}

export async function saveGraphicPreset(input: Record<string, unknown>, updatedBy: string): Promise<GraphicPreset> {
  await ensureLiveState();
  const type = typeof input.type === "string" ? input.type.trim().toUpperCase() : "";
  const primary = typeof input.content_primary === "string" ? input.content_primary.trim() : "";
  if (!type || !primary || !["LOWER_THIRD", "OFFERING", "SCRIPTURE", "SLATE", "TICKER"].includes(type)) throw new Error("A supported graphic type and primary content are required.");
  const id = randomUUID();
  const active = input.is_active_on_stream === true;
  const duration = input.duration_seconds == null ? 15 : normalizeDurationSeconds(input.duration_seconds);
  // An explicit expiry wins; a graphic created already on air otherwise expires after its duration, like setGraphicActive.
  const expiresAt = typeof input.expires_at === "string" && input.expires_at
    ? new Date(input.expires_at).toISOString()
    : active && duration > 0
      ? new Date(Date.now() + duration * 1000).toISOString()
      : null;
  await dbRun("INSERT INTO owner_graphics_presets(id,type,content_primary,content_secondary,is_active_on_stream,duration_seconds,expires_at,updated_by) VALUES(?,?,?,?,?,?,?,?)", [id, type, primary, typeof input.content_secondary === "string" ? input.content_secondary.trim() || null : null, active ? 1 : 0, duration, expiresAt, updatedBy]);
  const row = await dbGet<Record<string, unknown>>("SELECT * FROM owner_graphics_presets WHERE id=?", [id]);
  if (!row) throw new Error("Graphic preset was not saved.");
  return normalizePreset(row);
}

export async function saveGraphicsTheme(input: Record<string, unknown>, updatedBy: string): Promise<GraphicsTheme> {
  await ensureLiveState();
  const numberOrDefault = (value: unknown, fallback: number) => {
    const parsed = typeof value === "number" ? value : Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  const cornerRadius = Math.max(0, Math.min(64, numberOrDefault(input.corner_radius_px, 8)));
  const padding = Math.max(0, Math.min(128, numberOrDefault(input.padding_px, 24)));
  const opacity = Math.max(0, Math.min(100, numberOrDefault(input.background_opacity_percent, 80)));
  const placement = normalizePlacementAnchor(input.placement_anchor);
  const logo = cleanGraphicsMediaUrl(input.custom_logo_url);
  await dbRun("INSERT INTO owner_graphics_global_theme(id,corner_radius_px,padding_px,background_opacity_percent,placement_anchor,custom_logo_url,updated_at,updated_by) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET corner_radius_px=excluded.corner_radius_px,padding_px=excluded.padding_px,background_opacity_percent=excluded.background_opacity_percent,placement_anchor=excluded.placement_anchor,custom_logo_url=excluded.custom_logo_url,updated_at=excluded.updated_at,updated_by=excluded.updated_by", ["current_event", cornerRadius, padding, opacity, placement, logo, new Date().toISOString(), updatedBy]);
  const row = await dbGet<Record<string, unknown>>("SELECT * FROM owner_graphics_global_theme WHERE id=?", ["current_event"]);
  if (!row) throw new Error("Graphics theme was not saved.");
  return normalizeTheme(row) as GraphicsTheme;
}

export async function setGraphicActive(id: string, active: boolean, updatedBy: string): Promise<void> {
  await ensureLiveState();
  if (!id.trim()) throw new Error("Graphic id is required.");
  if (!active) {
    await dbRun("UPDATE owner_graphics_presets SET is_active_on_stream=?,expires_at=NULL,updated_by=? WHERE id=?", [dbBool(false), updatedBy, id]);
    return;
  }
  const row = await dbGet<{ duration_seconds: number | string | null }>("SELECT duration_seconds FROM owner_graphics_presets WHERE id=?", [id]);
  const duration = Math.max(0, Number(row?.duration_seconds) || 0);
  const expiresAt = duration > 0 ? new Date(Date.now() + duration * 1000).toISOString() : null;
  await dbRun("UPDATE owner_graphics_presets SET is_active_on_stream=?,expires_at=?,updated_by=? WHERE id=?", [dbBool(true), expiresAt, updatedBy, id]);
}
