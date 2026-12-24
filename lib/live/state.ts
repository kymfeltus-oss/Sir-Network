import { dbGet, dbRun, ensureDatabaseSchema, hasConfiguredProductionDatabase, type DbRow } from "@/lib/db";
import { LIVE_STREAM_STATE_ID, type ActiveFeedSource, type BroadcastCurrentState, type LiveStreamState, type PlaybackStatus, type PublishMode, type PublishStatus } from "@/lib/live/types";

type StateRow = DbRow & { audio_master_presets?: unknown };

const stateColumns = [
  "id", "is_live", "current_state", "imminent_live_started_at", "playback_url", "active_source",
  "primary_playback_url", "backup_playback_url", "primary_rtmp_ingest_url", "backup_rtmp_ingest_url",
  "camera_preview_hls_url", "publish_mode", "publish_status", "playback_status", "publish_error_message",
  "playback_error_message", "publisher_session_id", "publisher_channel", "publisher_session_expires_at", "publisher_user_id",
  "concert_title", "headliner_name", "ticket_capacity_limit", "gates_locked", "audio_master_presets",
  "updated_at", "updated_by",
].join(", ");

function text(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" && value.trim() ? value : null;
}

function enumValue<T extends string>(value: unknown, allowed: readonly T[], defaultValue: T): T {
  return typeof value === "string" && allowed.includes(value as T) ? value as T : defaultValue;
}

function parseJsonObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
    } catch {
      return {};
    }
  }
  return {};
}

function numberValue(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeRow(row: StateRow): LiveStreamState {
  const isLive = row.is_live === true || row.is_live === 1 || row.is_live === "1";
  const currentState = enumValue(row.current_state, ["offline", "scheduled", "imminent_live", "live"] as const, isLive ? "live" : "offline");
  const activeSource = enumValue(row.active_source, ["primary", "backup", "offline"] as const, "offline");
  const publishMode = enumValue(row.publish_mode, ["none", "external_hls", "rtmp_encoder", "browser_camera"] as const, "none");
  const publishStatus = enumValue(row.publish_status, ["offline", "preflight", "starting", "publishing", "ending", "error"] as const, isLive ? "publishing" : "offline");
  const playbackStatus = enumValue(row.playback_status, ["unconfigured", "ready", "playback_pending", "live", "error"] as const, isLive ? "playback_pending" : "unconfigured");

  return {
    id: text(row.id) ?? LIVE_STREAM_STATE_ID,
    is_live: isLive,
    current_state: currentState,
    imminent_live_started_at: text(row.imminent_live_started_at),
    playback_url: text(row.playback_url),
    active_source: activeSource,
    primary_playback_url: text(row.primary_playback_url),
    backup_playback_url: text(row.backup_playback_url),
    primary_rtmp_ingest_url: text(row.primary_rtmp_ingest_url),
    backup_rtmp_ingest_url: text(row.backup_rtmp_ingest_url),
    camera_preview_hls_url: text(row.camera_preview_hls_url),
    publish_mode: publishMode,
    publish_status: publishStatus,
    playback_status: playbackStatus,
    publish_error_message: text(row.publish_error_message),
    playback_error_message: text(row.playback_error_message),
    publisher_session_id: text(row.publisher_session_id),
    publisher_channel: text(row.publisher_channel),
    publisher_session_expires_at: numberValue(row.publisher_session_expires_at),
    publisher_user_id: numberValue(row.publisher_user_id),
    concert_title: text(row.concert_title) ?? "SIR. NETWORK Live",
    headliner_name: text(row.headliner_name) ?? "SIR. NETWORK",
    ticket_capacity_limit: numberValue(row.ticket_capacity_limit) ?? 500,
    gates_locked: row.gates_locked === true || row.gates_locked === 1 || row.gates_locked === "1",
    audio_master_presets: parseJsonObject(row.audio_master_presets),
    updated_at: text(row.updated_at) ?? new Date(0).toISOString(),
    updated_by: text(row.updated_by),
  };
}

export async function ensureLiveState(): Promise<LiveStreamState> {
  // The row exists on every call but the first ever, so the busy live routes read it without writing.
  const existing = await readLiveState();
  if (existing) return existing;
  await dbRun(
    `INSERT INTO live_stream_state (id, is_live, current_state, active_source, publish_mode, publish_status, playback_status, concert_title, headliner_name, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT (id) DO NOTHING`,
    [LIVE_STREAM_STATE_ID, 0, "offline", "offline", "none", "offline", "unconfigured", "SIR. NETWORK Live", "SIR. NETWORK"],
  );
  const row = await dbGet<StateRow>(`SELECT ${stateColumns} FROM live_stream_state WHERE id=?`, [LIVE_STREAM_STATE_ID]);
  if (!row) throw new Error("Live stream state row is unavailable.");
  return normalizeRow(row);
}

/** Read-only state path for high-frequency owner/status polling. */
export async function readLiveState(): Promise<LiveStreamState | null> {
  await ensureDatabaseSchema();
  const row = await dbGet<StateRow>(`SELECT ${stateColumns} FROM live_stream_state WHERE id=?`, [LIVE_STREAM_STATE_ID]);
  return row ? normalizeRow(row) : null;
}

const mutableColumns = new Set([
  "is_live", "current_state", "imminent_live_started_at", "playback_url", "active_source", "primary_playback_url",
  "backup_playback_url", "primary_rtmp_ingest_url", "backup_rtmp_ingest_url", "camera_preview_hls_url", "publish_mode",
  "publish_status", "playback_status", "publish_error_message", "playback_error_message", "publisher_session_id",
  "publisher_channel", "publisher_session_expires_at", "publisher_user_id", "concert_title", "headliner_name", "ticket_capacity_limit",
  "gates_locked", "audio_master_presets", "updated_by",
]);

export async function updateLiveState(patch: Record<string, unknown>): Promise<LiveStreamState> {
  const entries = Object.entries(patch).filter(([key]) => mutableColumns.has(key));
  if (entries.length === 0) return ensureLiveState();
  const normalized = entries.map(([key, value]) => {
    // Postgres stores these as BOOLEAN and postgres.js serializes anything but `true` as false; SQLite stores 0/1.
    if (["is_live", "gates_locked"].includes(key)) return [key, hasConfiguredProductionDatabase() ? Boolean(value) : value ? 1 : 0] as const;
    if (key === "audio_master_presets" && value && typeof value === "object") return [key, JSON.stringify(value)] as const;
    return [key, value] as const;
  });
  const assignments = normalized.map(([key], index) => `${key}=?${index === normalized.length - 1 ? "" : ","}`).join(" ");
  const values = normalized.map(([, value]) => value);
  values.push(new Date().toISOString(), LIVE_STREAM_STATE_ID);
  await dbRun(`UPDATE live_stream_state SET ${assignments}, updated_at=?, id=id WHERE id=?`, values);
  return ensureLiveState();
}

function configuredUrl(value: string | undefined) {
  const clean = value?.trim();
  return clean && clean !== "https://mux.com" ? clean : null;
}

function muxPlaybackUrl() {
  const playbackId = process.env.MUX_PRIMARY_PLAYBACK_ID?.trim() || process.env.MUX_PLAYBACK_ID?.trim();
  return playbackId ? `https://stream.mux.com/${encodeURIComponent(playbackId)}.m3u8` : null;
}

export function configuredFeedUrls(): { primary: string | null; backup: string | null } {
  const primary = configuredUrl(process.env.SIR_LIVE_PRIMARY_HLS_URL)
    || configuredUrl(process.env.PRIMARY_HLS_PLAYBACK_URL)
    || muxPlaybackUrl()
    || configuredUrl(process.env.NEXT_PUBLIC_HLS_STREAM_URL)
    || configuredUrl(process.env.ATTENDEE_PLAYBACK_HLS_URL)
    || null;
  const backup = configuredUrl(process.env.SIR_LIVE_BACKUP_HLS_URL)
    || configuredUrl(process.env.BACKUP_HLS_PLAYBACK_URL)
    || configuredUrl(process.env.ATTENDEE_BACKUP_HLS_URL)
    || null;
  return { primary, backup };
}

export function validPlaybackUrl(value: string | null): value is string {
  if (!value) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && Boolean(url.hostname);
  } catch {
    return false;
  }
}

/** Mux (and similar providers) answer failed playback requests with `{"error":{"messages":["..."]}}`. */
function providerErrorMessage(body: string): string | null {
  try {
    const messages = (JSON.parse(body) as { error?: { messages?: unknown } })?.error?.messages;
    if (!Array.isArray(messages)) return null;
    const first = messages.find((message): message is string => typeof message === "string" && message.trim().length > 0);
    return first ? first.trim().slice(0, 160) : null;
  } catch {
    return null;
  }
}

function isMuxHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "mux.com" || host.endsWith(".mux.com");
  } catch {
    return false;
  }
}

function describeHlsFailure(url: string, status: number, body: string): string {
  const providerMessage = providerErrorMessage(body);
  // Mux returns 412 "Live stream not active" for a valid playback ID whose live stream is receiving no video.
  if (status === 412 && isMuxHost(url) && (!providerMessage || /not active/i.test(providerMessage))) {
    return "Mux live stream is idle: no video is reaching it yet. Start streaming from vMix or OBS with this live stream's stream key, then run preflight again.";
  }
  return providerMessage
    ? `HLS endpoint returned HTTP ${status} (${providerMessage.replace(/\.+$/, "")}).`
    : `HLS endpoint returned HTTP ${status}.`;
}

export async function probeHlsManifest(url: string | null): Promise<{ reachable: boolean; detail: string }> {
  if (!validPlaybackUrl(url)) return { reachable: false, detail: "No valid HLS playback URL is configured." };
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/vnd.apple.mpegurl, application/x-mpegURL, */*", Range: "bytes=0-4095" },
      cache: "no-store",
      signal: AbortSignal.timeout(7_000),
    });
    const body = await response.text();
    if (!response.ok) return { reachable: false, detail: describeHlsFailure(url, response.status, body) };
    if (!body.includes("#EXTM3U")) return { reachable: false, detail: "HLS endpoint did not return an M3U8 manifest." };
    return { reachable: true, detail: "HLS manifest reachable." };
  } catch {
    return { reachable: false, detail: "HLS manifest could not be reached." };
  }
}

export function activePlayback(state: LiveStreamState): string | null {
  if (!state.is_live || state.publish_mode === "browser_camera") return null;
  if (state.active_source === "backup") return state.backup_playback_url;
  if (state.active_source === "primary") return state.primary_playback_url ?? state.playback_url;
  return null;
}

export function publicState(state: LiveStreamState) {
  return {
    isLive: state.is_live,
    active: state.is_live,
    status: state.is_live ? "LIVE" : "OFFLINE",
    state: state.current_state,
    source: state.active_source,
    publishMode: state.publish_mode,
    playbackStatus: state.playback_status,
    liveEventId: state.is_live ? LIVE_STREAM_STATE_ID : null,
    title: state.concert_title,
    headliner: state.headliner_name,
    updatedAt: state.updated_at,
  };
}
