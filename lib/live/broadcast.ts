import { randomUUID } from "node:crypto";
import { currentUser } from "@/lib/auth";
import { dbAll, dbGet, dbRun, ensureDatabaseSchema, type DbRow } from "@/lib/db";
import { PUBLISHER_LEASE_MS } from "@/lib/live/direct-camera";
import { expireSocietyLiveGate, resetSocietyLiveGate } from "@/lib/live/gate-reset";
import { forgetClosedLiveSignalPeers } from "@/lib/live/signal-peers";
import { clientTargetId, isReservedSignalId, publisherInboxes, type SignalRole } from "@/lib/live/signal-rules";
import { ensureLiveState, configuredFeedUrls, probeHlsManifest, updateLiveState, validPlaybackUrl } from "@/lib/live/state";
import { LIVE_STREAM_STATE_ID, type LiveStreamState, type OwnerPublisherSession, type PreflightCheck, type PublishMode } from "@/lib/live/types";
import { createLiveSession, endActiveLiveSession, endLapsedBrowserCameraBroadcast, isActiveGuestMediaChannel, transitionLiveSession } from "@/lib/live/session";
import { resolveVmixApiBaseUrl } from "@/lib/owner/vmix/config";

export type GoLiveMode = Exclude<PublishMode, "none">;

function vmixApiUrl(command?: string): string | null {
  const base = resolveVmixApiBaseUrl();
  if (!base) return null;
  try {
    const url = new URL(base);
    if (command) url.searchParams.set("Function", command);
    return url.toString();
  } catch {
    return null;
  }
}

async function vmixCommand(command: "StartStreaming" | "StopStreaming"): Promise<{ ok: boolean; detail: string }> {
  const url = vmixApiUrl(command);
  if (!url) return { ok: false, detail: "vMix control is not configured." };
  try {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(7_000) });
    if (!response.ok) return { ok: false, detail: `vMix returned HTTP ${response.status}.` };
    return { ok: true, detail: `vMix ${command} accepted.` };
  } catch {
    return { ok: false, detail: "vMix control endpoint is unreachable." };
  }
}

async function vmixReportsStreaming(): Promise<boolean> {
  const url = vmixApiUrl();
  if (!url) return false;
  try {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(7_000) });
    if (!response.ok) return false;
    const body = await response.text();
    return /<streaming>\s*(true|1)\s*<\/streaming>/i.test(body) || /streaming\s*=\s*["']true["']/i.test(body);
  } catch {
    return false;
  }
}

async function waitForVmixStreaming(): Promise<boolean> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (await vmixReportsStreaming()) return true;
    await new Promise((resolve) => setTimeout(resolve, 750));
  }
  return false;
}

function configuredPrimary(state: LiveStreamState): string | null {
  return state.primary_playback_url ?? configuredFeedUrls().primary;
}

function configuredBackup(state: LiveStreamState): string | null {
  return state.backup_playback_url ?? configuredFeedUrls().backup;
}

export async function buildPreflight(mode: GoLiveMode): Promise<PreflightCheck[]> {
  const state = await ensureLiveState();
  const checks: PreflightCheck[] = [
    { id: "database", label: "SIR database", status: "pass", detail: "Live state is readable from the SIR database." },
  ];

  if (mode === "browser_camera") {
    const expires = state.publisher_session_expires_at ?? 0;
    const sessionReady = Boolean(state.publisher_session_id && state.publisher_channel && expires > Date.now());
    const cameraConnected = sessionReady && state.publish_status === "publishing";
    checks.push({
      id: "camera-session",
      label: "Browser camera session",
      status: sessionReady ? "pass" : "fail",
      detail: sessionReady
        ? cameraConnected
          ? "An active owner camera session is connected."
          : "An active owner camera session is ready; connect the camera before going live."
        : "Create and connect an owner camera session first.",
    });
    checks.push({
      id: "camera-feed",
      label: "Browser camera feed",
      status: cameraConnected ? "pass" : "fail",
      detail: cameraConnected ? "The browser camera is publishing." : "Start the browser camera so the feed can connect before going live.",
    });
    checks.push({
      id: "signaling",
      label: "Camera signaling",
      status: "pass",
      detail: "SIR signaling endpoints are available for the active session.",
    });
    return checks;
  }

  const primary = configuredPrimary(state);
  const probe = await probeHlsManifest(primary);
  checks.push({
    id: "primary-feed",
    label: "Primary HLS feed",
    status: probe.reachable || mode === "rtmp_encoder" ? (probe.reachable ? "pass" : "warn") : "fail",
    detail: probe.reachable
      ? "Primary HLS manifest is reachable."
      : mode === "rtmp_encoder"
        ? "HLS manifest is not live yet; it will be checked again after vMix starts."
        : probe.detail,
  });
  const backup = configuredBackup(state);
  if (backup) {
    const backupProbe = await probeHlsManifest(backup);
    checks.push({ id: "backup-feed", label: "Backup HLS feed", status: backupProbe.reachable ? "pass" : "warn", detail: backupProbe.detail });
  } else {
    checks.push({ id: "backup-feed", label: "Backup HLS feed", status: "warn", detail: "No backup HLS feed is configured." });
  }
  if (mode === "rtmp_encoder") {
    const url = vmixApiUrl();
    if (!url) {
      checks.push({ id: "encoder", label: "Encoder control", status: "fail", detail: "vMix control is not configured." });
    } else {
      try {
        const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(7_000) });
        checks.push({ id: "encoder", label: "Encoder control", status: response.ok ? "pass" : "fail", detail: response.ok ? "vMix control endpoint is reachable." : `vMix returned HTTP ${response.status}.` });
      } catch {
        checks.push({ id: "encoder", label: "Encoder control", status: "fail", detail: "vMix control endpoint is unreachable." });
      }
    }
  }
  return checks;
}

function hasFailure(checks: PreflightCheck[]) {
  return checks.some((check) => check.status === "fail");
}

export async function runPreflight(mode: GoLiveMode) {
  const checks = await buildPreflight(mode);
  return { checks, blocked: hasFailure(checks) };
}

export async function runGoLive(mode: GoLiveMode, actor: string): Promise<{ ok: boolean; state: LiveStreamState; message: string }> {
  const state = await ensureLiveState();
  if (state.is_live) return { ok: false, state, message: "Broadcast is already live." };
  const { checks, blocked } = await runPreflight(mode);
  if (blocked) return { ok: false, state, message: checks.filter((check) => check.status === "fail").map((check) => check.detail).join(" ") };
  if (mode === "browser_camera" && state.publish_status !== "publishing") {
    return { ok: false, state, message: "Connect the browser camera before starting the broadcast." };
  }

  const primary = configuredPrimary(state);
  const backup = configuredBackup(state);
  if (mode === "rtmp_encoder") {
    const started = await vmixCommand("StartStreaming");
    if (!started.ok) return { ok: false, state, message: started.detail };
    if (!(await waitForVmixStreaming())) {
      await vmixCommand("StopStreaming");
      return { ok: false, state, message: "vMix did not confirm an active stream after start." };
    }
    const playbackProbe = await probeHlsManifest(primary);
    if (!playbackProbe.reachable) {
      await vmixCommand("StopStreaming");
      return { ok: false, state, message: `vMix is streaming, but the primary HLS playback check failed: ${playbackProbe.detail}` };
    }
  }

  await expireSocietyLiveGate();
  const session = await createLiveSession(actor, state.concert_title, mode);
  try {
    const next = await updateLiveState({
      is_live: true,
      current_state: "live",
      active_source: mode === "browser_camera" ? "offline" : "primary",
      primary_playback_url: primary,
      backup_playback_url: backup,
      playback_url: mode === "browser_camera" ? null : primary,
      publish_mode: mode,
      publish_status: "publishing",
      playback_status: mode === "browser_camera" ? "ready" : "live",
      publish_error_message: null,
      playback_error_message: null,
      updated_by: actor,
    });
    await transitionLiveSession(session.id, "live", actor);
    return { ok: true, state: next, message: "Broadcast is live." };
  } catch (error) {
    await transitionLiveSession(session.id, "failed", actor).catch(() => undefined);
    throw error;
  }
}

export async function endBroadcast(actor: string): Promise<LiveStreamState> {
  const state = await ensureLiveState();
  if (state.publish_mode === "rtmp_encoder") await vmixCommand("StopStreaming");
  const next = await updateLiveState({
    is_live: false,
    current_state: "offline",
    active_source: "offline",
    playback_url: null,
    publish_status: "offline",
    playback_status: "unconfigured",
    publish_mode: "none",
    publish_error_message: null,
    playback_error_message: null,
    publisher_session_id: null,
    publisher_channel: null,
    publisher_session_expires_at: null,
    updated_by: actor,
  });
  await endActiveLiveSession(actor);
  // Not only when `state` was live: the camera page closes its camera session, which takes it off air, just before this.
  await resetSocietyLiveGate();
  return next;
}

export async function switchFeed(source: "primary" | "backup", actor: string): Promise<{ ok: boolean; state: LiveStreamState; message: string }> {
  const state = await ensureLiveState();
  if (!state.is_live || state.publish_mode === "browser_camera") return { ok: false, state, message: "Feed switching requires an active external broadcast." };
  const url = source === "primary" ? configuredPrimary(state) : configuredBackup(state);
  const probe = await probeHlsManifest(url);
  if (!probe.reachable) return { ok: false, state, message: probe.detail };
  const next = await updateLiveState({ active_source: source, playback_url: url, playback_status: "live", updated_by: actor });
  return { ok: true, state: next, message: `Active feed switched to ${source}.` };
}

export async function createPublisherSession(actor: string, actorUserId: number): Promise<{ session: OwnerPublisherSession | null; state: LiveStreamState; error: string | null }> {
  // A phone can reopen the publisher after a tab was suspended. Force the lease check here so an expired
  // browser-camera broadcast is ended before the new owner session is issued. Active external broadcasts still
  // remain protected by the is_live guard below.
  await endLapsedBrowserCameraBroadcast(true);
  const state = await ensureLiveState();
  if (state.is_live) return { session: null, state, error: "End the active broadcast before creating a camera session." };
  const sessionId = randomUUID();
  const channel = `sir-live-camera-${sessionId}`;
  // A lease, not a fixed lifetime: the camera page renews it (renewPublisherSession) for as long as it stays open.
  const expiresAt = Date.now() + PUBLISHER_LEASE_MS;
  const next = await updateLiveState({
    publish_mode: "browser_camera",
    publish_status: "starting",
    publish_error_message: null,
    publisher_session_id: sessionId,
    publisher_channel: channel,
    publisher_session_expires_at: expiresAt,
    publisher_user_id: actorUserId,
    updated_by: actor,
  });
  return { session: { sessionId, channel, expiresAt: new Date(expiresAt).toISOString() }, state: next, error: null };
}

/** The camera is publishing. One statement that only touches a session that is still current, so it neither waits on a
    separate read nor overwrites a newer session that replaced this one in between. */
export async function activatePublisherSession(sessionId: string, actor: string, actorUserId: number): Promise<{ ok: boolean; error: string | null }> {
  await ensureDatabaseSchema();
  const now = Date.now();
  const row = await dbGet<DbRow>(
    `UPDATE live_stream_state SET publish_mode=?,publish_status=?,publish_error_message=NULL,publisher_session_expires_at=?,publisher_user_id=?,updated_by=?,updated_at=?
     WHERE id=? AND publisher_session_id=? AND publisher_channel IS NOT NULL AND publisher_session_expires_at>? RETURNING id`,
    ["browser_camera", "publishing", now + PUBLISHER_LEASE_MS, actorUserId, actor, new Date(now).toISOString(), LIVE_STREAM_STATE_ID, sessionId, now],
  );
  return row ? { ok: true, error: null } : { ok: false, error: "Publisher session is no longer active." };
}

/* The camera page's heartbeat. Extends the lease of a session that is still current; a lapsed lease is final
   (endLapsedBrowserCameraBroadcast ends it), so the page must start a new session. */
export async function renewPublisherSession(sessionId: string): Promise<{ expiresAt: number | null; error: string | null }> {
  await ensureDatabaseSchema();
  const now = Date.now();
  const expiresAt = now + PUBLISHER_LEASE_MS;
  const row = await dbGet<DbRow>(
    `UPDATE live_stream_state SET publisher_session_expires_at=?
     WHERE id=? AND publisher_session_id=? AND publisher_channel IS NOT NULL AND publisher_session_expires_at>? RETURNING id`,
    [expiresAt, LIVE_STREAM_STATE_ID, sessionId, now],
  );
  return row ? { expiresAt, error: null } : { expiresAt: null, error: "Publisher session is no longer active." };
}

export async function clearPublisherSession(sessionId: string | null, actor: string): Promise<LiveStreamState> {
  const state = await ensureLiveState();
  // A named session must still be the current one. The camera page's pagehide teardown can arrive from a stale tab
  // after its session already lapsed; it must not take down whatever is on air now.
  if (sessionId && sessionId !== state.publisher_session_id) return state;
  const wasLiveBrowserSession = state.is_live && state.publish_mode === "browser_camera";
  const next = await updateLiveState({
    ...(state.publish_mode === "browser_camera" ? { is_live: false, current_state: "offline", active_source: "offline", playback_url: null, playback_status: "unconfigured" } : {}),
    publisher_session_id: null,
    publisher_channel: null,
    publisher_session_expires_at: null,
    publisher_user_id: null,
    publish_mode: "none",
    publish_status: "offline",
    publish_error_message: null,
    updated_by: actor,
  });
  if (wasLiveBrowserSession) await endActiveLiveSession(actor);
  return next;
}

/** The live browser-camera channel in `state`, or null; a lease that has run out counts as no channel. */
function cameraChannelIn(state: LiveStreamState): string | null {
  if (!state.is_live || state.publish_mode !== "browser_camera") return null;
  if (!state.publisher_channel || (state.publisher_session_expires_at ?? 0) <= Date.now()) return null;
  return state.publisher_channel;
}

function publisherSessionIn(state: LiveStreamState, sessionId: string, channel: string): boolean {
  return Boolean(state.publisher_session_id === sessionId && state.publisher_channel === channel && (state.publisher_session_expires_at ?? 0) > Date.now());
}

/**
 * One live-state read for a signaling request. The lapsed-lease cleanup (which reads the state again, then writes)
 * runs only when this read shows a browser-camera lease that has run out, the one case it acts on, instead of on
 * every poll. An expired lease already counts as no channel above, so callers get the same answer either way.
 */
async function cameraState(): Promise<LiveStreamState> {
  const state = await ensureLiveState();
  if (state.publish_mode === "browser_camera" && state.publisher_session_id && (state.publisher_session_expires_at ?? 0) <= Date.now()) {
    await endLapsedBrowserCameraBroadcast();
  }
  return state;
}

export async function activeCameraChannel(): Promise<string | null> {
  return cameraChannelIn(await cameraState());
}

export async function isCurrentPublisherSession(sessionId: string, channel: string): Promise<boolean> {
  return publisherSessionIn(await ensureLiveState(), sessionId, channel);
}

/** A client-provided session id is only useful after it is tied to the authenticated publisher account. */
export async function isVerifiedPublisherSession(request: Request, sessionId: string, channel: string): Promise<boolean> {
  const user = await currentUser(request);
  if (!user || !sessionId || !channel) return false;
  const state = await ensureLiveState();
  return Boolean(
    state.publish_mode === "browser_camera"
      && state.publisher_session_id === sessionId
      && state.publisher_channel === channel
      && state.publisher_session_expires_at
      && state.publisher_session_expires_at > Date.now()
      && state.publisher_user_id === Number(user.id),
  );
}

/* Old signals are cleared at most this often per server instance: viewers joining send many signals at once, and each
   clear reads the whole table. */
const SIGNAL_CLEANUP_INTERVAL_MS = 30_000;
const SIGNAL_LIFETIME_MS = 10 * 60 * 1000;
let lastSignalCleanup = 0;

export async function storeSignal(id: string, channel: string, senderId: string, targetId: string | null, payload: unknown): Promise<void> {
  const nowMs = Date.now();
  if (nowMs - lastSignalCleanup >= SIGNAL_CLEANUP_INTERVAL_MS) {
    lastSignalCleanup = nowMs;
    await dbRun("DELETE FROM live_camera_signals WHERE created < ?", [nowMs - SIGNAL_LIFETIME_MS]);
    // A minute later than the signals, so an id is never free while a signal to it can still be read.
    await forgetClosedLiveSignalPeers(nowMs - SIGNAL_LIFETIME_MS - 60_000);
  }
  await dbRun("INSERT INTO live_camera_signals(id,channel,sender_id,target_id,payload,created) VALUES(?,?,?,?,?,?)", [id, channel, senderId, targetId, JSON.stringify(payload), Date.now()]);
}

/** `role` is the caller's verified role, and a viewer's `clientId` must already be claimed by it (signal-peers.ts). A viewer
    gets what the publisher sent it, plus online and offline notices; only the publisher gets what viewers sent. */
export async function readSignals(channel: string, after: number, clientId: string, role: SignalRole, sessionId?: string) {
  // Also covers WebRTC diagnostics, which are written for server-side reading only (scripts/read-camera-diagnostics.mjs).
  if (isReservedSignalId(clientId, role)) throw new Error("Camera signaling channel is unavailable.");
  // The same state read answers both "is this the live channel" and "is this the publisher's own session".
  const state = await cameraState();
  if (cameraChannelIn(state) !== channel) {
    const publisher = sessionId ? publisherSessionIn(state, sessionId, channel) : false;
    if (!publisher && !(await isActiveGuestMediaChannel(channel))) throw new Error("Camera signaling channel is unavailable.");
  }
  const addresses = role === "publisher" ? publisherInboxes(clientId) : [clientId];
  const rows = await dbAll<DbRow>(
    `SELECT id,sender_id,target_id,payload,created FROM live_camera_signals WHERE channel=? AND created>? AND (target_id IS NULL OR target_id IN (${addresses.map(() => "?").join(",")})) ORDER BY created ASC LIMIT 500`,
    [channel, Math.max(after, Date.now() - SIGNAL_LIFETIME_MS), ...addresses],
  );
  const signals = (rows ?? []).map((row) => ({
    id: String(row.id),
    senderId: String(row.sender_id),
    targetId: clientTargetId(row.target_id ? String(row.target_id) : null),
    payload: typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload,
    created: Number(row.created),
  }));
  // Rows stored by the version before this one can hold a viewer's request addressed to everyone.
  return role === "publisher" ? signals : signals.filter((signal) => signal.targetId !== null || String(signal.payload?.type).startsWith("publisher-"));
}
