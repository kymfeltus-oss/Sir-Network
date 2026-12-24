import { createHash, randomBytes, randomUUID } from "node:crypto";
import { databaseMode, dbAll, dbBool, dbGet, dbRun, dbTransaction, ensureDatabaseSchema, hasConfiguredProductionDatabase, type DbRow } from "@/lib/db";
import { PUBLISHER_LEASE_MS } from "@/lib/live/direct-camera";
import { joinRequestsOpen } from "@/lib/live/join-requests";
import { ensureLiveState } from "@/lib/live/state";
import { LIVE_STREAM_STATE_ID, MAX_LIVE_GUESTS, type LiveChatSettings, type LiveParticipant, type LiveParticipantStatus, type LiveSession, type LiveSessionEvent } from "@/lib/live/types";

export class LiveSessionError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
    this.name = "LiveSessionError";
  }
}

type SessionRow = DbRow;
type ParticipantRow = DbRow;

const ACTIVE_SESSION_STATUSES = ["starting", "live", "ending"] as const;
const ACTIVE_PARTICIPANT_STATUSES = ["requested", "admitted", "connected"] as const;

/* The publisher-lease lapse check (endLapsedBrowserCameraBroadcast) runs on reads viewers poll often; check at most
   this often per server instance. */
const LEASE_CHECK_INTERVAL_MS = 5_000;
let lastLeaseCheck = 0;
const LIVE_VIEWER_WINDOW_MS = 50_000;

/* The guest page checks in through its invite poll. One silent this long (phone died, no signal, browser closed) loses
   its spot. A new server instance waits a little before its first check, so guests already on stage can check in. */
const GUEST_SILENCE_MS = 90_000;
const GUEST_CHECK_IN_MS = 15_000;
const GUEST_CHECK_INTERVAL_MS = 10_000;
const instanceStartedAt = Date.now();
let lastGuestCheck = 0;

/* The line of viewers asking to join, and how soon someone may ask again. */
const MAX_WAITING_GUESTS = 50;
const ASK_AGAIN_MS = 10_000;
const ASK_AGAIN_AFTER_NO_MS = 2 * 60_000;

function guestMediaContract() {
  return { ready: true, architecture: "direct_p2p" as const, maxGuests: MAX_LIVE_GUESTS, blocker: null };
}

function isTrue(value: unknown) {
  return value === true || value === 1 || value === "1";
}

function parseArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function iso(value: unknown): string | null {
  if (value == null) return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return null;
  return new Date(number).toISOString();
}

function sessionFromRow(row: SessionRow): LiveSession {
  const architecture = row.media_architecture === "sfu_required" ? "sfu_required" : "direct_p2p";
  const status = ACTIVE_SESSION_STATUSES.includes(String(row.status) as (typeof ACTIVE_SESSION_STATUSES)[number])
    ? String(row.status)
    : row.status === "failed" ? "failed" : "ended";
  return {
    id: String(row.id),
    hostUserId: row.host_user_id == null ? null : Number(row.host_user_id),
    title: String(row.title || "SIR. NETWORK Live"),
    status: status as LiveSession["status"],
    mediaArchitecture: architecture,
    startedAt: iso(row.started_at) ?? new Date(0).toISOString(),
    endedAt: iso(row.ended_at),
    revision: Number(row.revision || 0),
  };
}

function participantFromRow(row: ParticipantRow): LiveParticipant {
  const status = String(row.status) as LiveParticipantStatus;
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    userId: row.user_id == null ? null : Number(row.user_id),
    handle: row.handle == null ? null : String(row.handle),
    displayName: String(row.display_name || row.name || row.handle || "Guest"),
    role: row.role === "host" ? "host" : "guest",
    status: ["requested", "admitted", "connected", "left", "removed", "declined"].includes(status) ? status : "left",
    audioMuted: isTrue(row.audio_muted),
    videoMuted: isTrue(row.video_muted),
    mediaChannel: row.media_channel == null ? null : String(row.media_channel),
    requestedAt: iso(row.requested_at),
    admittedAt: iso(row.admitted_at),
    connectedAt: iso(row.connected_at),
    leftAt: iso(row.left_at ?? row.removed_at),
  };
}

function chatSettingsFromRow(row: DbRow, sessionId: string): LiveChatSettings {
  return {
    sessionId,
    enabled: isTrue(row.enabled),
    readOnly: isTrue(row.read_only),
    slowModeSeconds: Math.max(0, Number(row.slow_mode_seconds || 0)),
    blockedKeywords: parseArray(row.blocked_keywords).map((keyword) => keyword.trim().toLowerCase()).filter(Boolean),
    revision: Number(row.revision || 0),
  };
}

async function findActiveSessionRow(): Promise<SessionRow | null> {
  await ensureDatabaseSchema();
  return dbGet<SessionRow>("SELECT * FROM live_sessions WHERE status IN (?,?,?) ORDER BY created_at DESC LIMIT 1", [...ACTIVE_SESSION_STATUSES]);
}

async function insertLiveSessionRows(
  id: string,
  host: { id: number; handle: string; name: string },
  title: string,
  mode: string,
  status: "starting" | "live",
  now: number,
  hostMediaChannel?: string | null,
) {
  await dbRun(
    "INSERT INTO live_sessions(id,host_user_id,title,status,media_architecture,started_at,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
    [id, host.id, title.slice(0, 160) || "SIR. NETWORK Live", status, "direct_p2p", now, 0, now, now],
  );
  const participantId = randomUUID();
  await dbRun(
    "INSERT INTO live_session_participants(id,session_id,user_id,role,status,display_name,media_channel,audio_muted,video_muted,connected_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
    [participantId, id, host.id, "host", "connected", host.name || host.handle, hostMediaChannel || `sir-live-host-${id}`, dbBool(false), dbBool(false), now, now],
  );
  await dbRun(
    "INSERT INTO live_session_chat_settings(session_id,enabled,read_only,slow_mode_seconds,blocked_keywords,revision,updated_at,updated_by) VALUES(?,?,?,?,?,?,?,?)",
    [id, dbBool(true), dbBool(false), 0, JSON.stringify([]), 0, now, host.id],
  );
  await publishLiveEvent(id, "live.session.created", host.id, participantId, { mode, reconciled: status === "live" });
}

async function reconcileActiveBrowserCameraSession(): Promise<SessionRow | null> {
  const id = randomUUID();
  const now = Date.now();
  let existing: SessionRow | null = null;
  let created = false;
  await dbTransaction(async () => {
    if (hasConfiguredProductionDatabase()) await dbRun("SELECT pg_advisory_xact_lock(hashtext(?))", ["sir.live.active-session"]);
    existing = await findActiveSessionRow();
    if (existing) return;
    const state = await ensureLiveState();
    if (!state.is_live || state.publish_mode !== "browser_camera" || !state.updated_by) return;
    // A lapsed publisher lease means the camera page is gone: never revive a session for it.
    if ((state.publisher_session_expires_at ?? 0) <= now) return;
    const host = await userByEmail(state.updated_by);
    if (!host) return;
    await insertLiveSessionRows(id, host, state.concert_title, state.publish_mode, "live", now, state.publisher_channel);
    created = true;
  });
  return existing ?? (created ? await sessionRowById(id) : null);
}

async function activeSessionRow(): Promise<SessionRow | null> {
  await endLapsedBrowserCameraBroadcast();
  const row = await findActiveSessionRow();
  return row ?? reconcileActiveBrowserCameraSession();
}

async function sessionRowById(sessionId: string): Promise<SessionRow | null> {
  return dbGet<SessionRow>("SELECT * FROM live_sessions WHERE id=?", [sessionId]);
}

async function userByEmail(email: string) {
  return dbGet<{ id: number; handle: string; name: string }>("SELECT id,handle,name FROM users WHERE LOWER(email)=LOWER(?)", [email]);
}

async function assertHost(session: SessionRow, actorEmail: string) {
  const user = await userByEmail(actorEmail);
  if (!user || Number(session.host_user_id) !== Number(user.id)) throw new LiveSessionError("Only the live host can perform this action.", 403);
  return user;
}

export async function assertActiveLiveHost(actorEmail: string) {
  await ensureDatabaseSchema();
  const session = await activeSessionRow();
  if (!session) throw new LiveSessionError("Live session is unavailable while the broadcast is offline.", 409);
  const actor = await assertHost(session, actorEmail);
  return { session: sessionFromRow(session), actor };
}

async function participantsFor(sessionId: string, includeMediaChannel: boolean): Promise<LiveParticipant[]> {
  const rows = await dbAll<ParticipantRow>(
    `SELECT p.*,u.handle,u.name
       FROM live_session_participants p
       LEFT JOIN users u ON u.id=p.user_id
      WHERE p.session_id=?${includeMediaChannel ? "" : " AND (p.role='host' OR p.status IN ('admitted','connected'))"}
      ORDER BY CASE WHEN p.role='host' THEN 0 ELSE 1 END,p.requested_at ASC,p.updated_at ASC`,
    [sessionId],
  );
  return rows.map((row) => {
    const participant = participantFromRow(row);
    if (!includeMediaChannel) {
      const publicMediaChannel = participant.role === "guest" && ["admitted", "connected"].includes(participant.status) ? participant.mediaChannel : null;
      return { ...participant, mediaChannel: publicMediaChannel, userId: null };
    }
    return participant;
  });
}

export async function isActiveGuestMediaChannel(channel: string) {
  await ensureDatabaseSchema();
  const row = await dbGet<{ id: string }>(
    `SELECT p.id
       FROM live_session_participants p
       JOIN live_sessions s ON s.id=p.session_id
      WHERE p.media_channel=? AND p.role=? AND p.status IN (?,?) AND s.status IN (?,?)
      LIMIT 1`,
    [channel, "guest", "admitted", "connected", "starting", "live"],
  );
  return Boolean(row);
}

/** Used only by the invite page so an unadmitted signed-in guest can keep polling for admission. */
export async function isCurrentGuestParticipant(userId: number, sessionId: string) {
  const row = await dbGet<{ id: string }>(
    "SELECT p.id FROM live_session_participants p JOIN live_sessions s ON s.id=p.session_id WHERE p.user_id=? AND p.session_id=? AND p.role=? AND p.status IN (?,?,?) AND s.status IN (?,?,?) LIMIT 1",
    [userId, sessionId, "guest", "requested", "admitted", "connected", "starting", "live", "ending"],
  );
  return Boolean(row);
}

/** The guest publisher may reconcile viewers, but only from its own admitted participant record and channel. */
export async function isVerifiedGuestPublisher(userId: number, sessionId: string, channel: string) {
  const row = await dbGet<{ id: string }>(
    "SELECT p.id FROM live_session_participants p JOIN live_sessions s ON s.id=p.session_id WHERE p.user_id=? AND p.session_id=? AND p.role=? AND p.media_channel=? AND p.status IN (?,?) AND s.status IN (?,?) LIMIT 1",
    [userId, sessionId, "guest", channel, "admitted", "connected", "starting", "live"],
  );
  return Boolean(row);
}

export async function publishLiveEvent(sessionId: string, type: string, actorUserId: number | null, participantId: string | null, payload: Record<string, unknown> = {}) {
  const id = randomUUID();
  await dbRun(
    "INSERT INTO live_session_events(id,session_id,type,actor_user_id,participant_id,payload,created_at) VALUES(?,?,?,?,?,?,?)",
    [id, sessionId, type, actorUserId, participantId, JSON.stringify(payload), Date.now()],
  );
  return id;
}

export async function readLiveEvents(sessionId: string, after = 0): Promise<LiveSessionEvent[]> {
  const rows = await dbAll<DbRow>(
    "SELECT id,session_id,type,actor_user_id,participant_id,payload,created_at FROM live_session_events WHERE session_id=? AND created_at>? ORDER BY created_at ASC,id ASC LIMIT 200",
    [sessionId, Math.max(0, after)],
  );
  return rows.map((row) => ({
    id: String(row.id),
    sessionId: String(row.session_id),
    type: String(row.type),
    actorUserId: row.actor_user_id == null ? null : Number(row.actor_user_id),
    participantId: row.participant_id == null ? null : String(row.participant_id),
    payload: row.payload && typeof row.payload === "object" ? row.payload as Record<string, unknown> : parseObject(row.payload),
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
  }));
}

/** Session events for anyone but the host. The details hold things only the host may see: the blocked words, the text of
    messages since removed, the names of people asking to join. The guest page needs just these two. */
export function eventsForViewers(events: LiveSessionEvent[]): LiveSessionEvent[] {
  return events.map((event) => {
    const { muted, reason } = event.payload;
    return { ...event, actorUserId: null, payload: { ...(typeof muted === "boolean" ? { muted } : {}), ...(typeof reason === "string" ? { reason } : {}) } };
  });
}

function parseObject(value: unknown): Record<string, unknown> {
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

export async function getActiveLiveSession(): Promise<LiveSession | null> {
  await ensureDatabaseSchema();
  const row = await activeSessionRow();
  return row ? sessionFromRow(row) : null;
}

export async function getLiveSessionSnapshot(sessionId?: string, includePrivate = false) {
  await ensureDatabaseSchema();
  await releaseSilentGuestsQuietly();
  if (databaseMode() === "postgres") return getPostgresLiveSessionSnapshot(sessionId, includePrivate);
  const row = sessionId ? await sessionRowById(sessionId) : await activeSessionRow();
  if (!row) return null;
  const id = String(row.id);
  const settingsRow = await dbGet<DbRow>("SELECT * FROM live_session_chat_settings WHERE session_id=?", [id]);
  const settings = settingsRow ? chatSettingsFromRow(settingsRow, id) : { sessionId: id, enabled: true, readOnly: false, slowModeSeconds: 0, blockedKeywords: [], revision: 0 };
  return {
    session: sessionFromRow(row),
    participants: await participantsFor(id, includePrivate),
    chat: settings,
    guestMedia: guestMediaContract(),
  };
}

function parseRows(value: unknown): DbRow[] {
  if (Array.isArray(value)) return value.filter((item): item is DbRow => Boolean(item && typeof item === "object" && !Array.isArray(item)));
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is DbRow => Boolean(item && typeof item === "object" && !Array.isArray(item))) : [];
  } catch {
    return [];
  }
}

/** Viewer-facing Postgres snapshot: one query, with participants, chat settings, and presence count included. */
async function getPostgresLiveSessionSnapshot(sessionId?: string, includePrivate = false) {
  await ensureDatabaseSchema();
  const row = await dbGet<DbRow>(`
    SELECT s.*,
      (SELECT row_to_json(cs) FROM live_session_chat_settings cs WHERE cs.session_id=s.id) AS chat_json,
      COALESCE((
        SELECT json_agg(json_build_object(
          'id',p.id,'session_id',p.session_id,'user_id',p.user_id,'handle',u.handle,'name',u.name,
          'role',p.role,'status',p.status,'display_name',p.display_name,'media_channel',p.media_channel,
          'audio_muted',p.audio_muted,'video_muted',p.video_muted,'requested_at',p.requested_at,
          'admitted_at',p.admitted_at,'connected_at',p.connected_at,'left_at',p.left_at,
          'removed_at',p.removed_at,'updated_at',p.updated_at
        ) ORDER BY CASE WHEN p.role='host' THEN 0 ELSE 1 END,p.requested_at ASC,p.updated_at ASC)
        FROM live_session_participants p
        LEFT JOIN users u ON u.id=p.user_id
        WHERE p.session_id=s.id${includePrivate ? "" : " AND (p.role='host' OR p.status IN ('admitted','connected'))"}
      ), '[]'::json) AS participants_json,
      (SELECT COUNT(*) FROM live_viewer_presence vp WHERE vp.session_id=s.id AND vp.last_seen>?) AS viewer_count
    FROM live_sessions s
    WHERE ${sessionId ? 's.id=?' : "s.status IN ('starting','live','ending')"}
    ORDER BY s.created_at DESC
    LIMIT 1
  `, sessionId ? [Date.now() - LIVE_VIEWER_WINDOW_MS, sessionId] : [Date.now() - LIVE_VIEWER_WINDOW_MS]);
  if (!row) return null;

  const id = String(row.id);
  const chatRow = row.chat_json && typeof row.chat_json === "object" ? row.chat_json as DbRow : null;
  const settings = chatRow ? chatSettingsFromRow(chatRow, id) : { sessionId: id, enabled: true, readOnly: false, slowModeSeconds: 0, blockedKeywords: [], revision: 0 };
  const participants = parseRows(row.participants_json).map((participantRow) => {
    const participant = participantFromRow(participantRow);
    if (includePrivate) return participant;
    const publicMediaChannel = participant.role === "guest" && ["admitted", "connected"].includes(participant.status) ? participant.mediaChannel : null;
    return { ...participant, mediaChannel: publicMediaChannel, userId: null };
  });
  return {
    session: sessionFromRow(row),
    participants,
    chat: settings,
    guestMedia: guestMediaContract(),
    viewerCount: Number(row.viewer_count || 0),
  };
}

export async function createLiveSession(actorEmail: string, title: string, mode: string) {
  await ensureDatabaseSchema();
  const host = await userByEmail(actorEmail);
  if (!host) throw new LiveSessionError("The live host account is unavailable.", 403);
  const now = Date.now();
  const id = randomUUID();
  let existing: SessionRow | null = null;
  await dbTransaction(async () => {
    // SQLite is serialized by dbTransaction. PostgreSQL needs an explicit transaction-scoped lock so two
    // simultaneous owner clicks cannot both observe an empty active-session set.
    if (hasConfiguredProductionDatabase()) await dbRun("SELECT pg_advisory_xact_lock(hashtext(?))", ["sir.live.active-session"]);
    // Re-check inside the transaction so two concurrent Go Live requests cannot create two active rooms.
    existing = await activeSessionRow();
    if (existing) return;
    await insertLiveSessionRows(id, host, title, mode, "starting", now);
  });
  if (existing) return sessionFromRow(existing);
  return sessionFromRow((await sessionRowById(id))!);
}

/* Gifts are booked against a live_broadcasts row that lib/monetization/broadcasts.ts opens lazily for the active
   session. Only one session can be active, so once it ends every row still open is over: close them all. That also
   closes rows left open by broadcasts that ended before this existed. Times are epoch milliseconds, like started_at. */
async function closeOpenGiftBroadcasts(now: number) {
  await dbRun("UPDATE live_broadcasts SET ended_at=?,open_slot=NULL WHERE ended_at IS NULL", [now]);
}

export async function transitionLiveSession(sessionId: string, status: "live" | "failed", actorEmail: string) {
  const session = await sessionRowById(sessionId);
  if (!session) throw new LiveSessionError("Live session is unavailable.", 404);
  const actor = await assertHost(session, actorEmail);
  const now = Date.now();
  await dbRun("UPDATE live_sessions SET status=?,revision=revision+1,updated_at=? WHERE id=?", [status, now, sessionId]);
  if (status === "failed") await closeOpenGiftBroadcasts(now);
  await publishLiveEvent(sessionId, status === "live" ? "live.session.started" : "live.session.failed", actor.id, null, {});
}

async function endSessionRow(session: SessionRow, actorUserId: number | null, payload: Record<string, unknown> = {}) {
  const now = Date.now();
  await dbTransaction(async () => {
    await dbRun("UPDATE live_sessions SET status=?,ended_at=?,revision=revision+1,updated_at=? WHERE id=?", ["ended", now, now, session.id]);
    await dbRun("UPDATE live_session_participants SET status=?,left_at=?,updated_at=? WHERE session_id=? AND status IN (?,?,?)", ["left", now, now, session.id, ...ACTIVE_PARTICIPANT_STATUSES]);
    await closeOpenGiftBroadcasts(now);
    await publishLiveEvent(String(session.id), "live.session.ended", actorUserId, null, payload);
    // The admin audit log (lib/audit-log.ts) names whoever ended a show that someone else was hosting.
    if (actorUserId !== null && actorUserId !== Number(session.host_user_id)) {
      await dbRun("INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)", [actorUserId, "broadcast.end_other_host", session.host_user_id ?? null, Math.floor(now / 1000)]);
    }
  });
  // Every way a live can end comes through here: the owner, a closed camera page, a lapsed lease.
  const { stopRelay } = await import("@/lib/live/relay");
  await stopRelay(String(session.id));
}

/** Any owner, admin or producer account may end the show, not only its host: the picture is already off air when this
    runs, and a refusal here would leave the room open with nothing in it. Callers check the account (requireOwner). */
export async function endActiveLiveSession(actorEmail: string) {
  const session = await activeSessionRow();
  if (!session) return null;
  const actor = await userByEmail(actorEmail);
  await endSessionRow(session, actor ? Number(actor.id) : null);
  return sessionFromRow((await sessionRowById(String(session.id)))!);
}

/* Ends a browser-camera broadcast whose publisher lease has lapsed (see PUBLISHER_LEASE_MS): takes it off air,
   clears the publisher session and ends the live session, so viewers never sit in an ON AIR room with no camera.
   Called from the reads viewers poll (status, feed, camera channel). Once lapsed, a lease cannot be renewed, so this
   cannot race the owner's heartbeat; the WHERE clause only guards against a new session created in the meantime. */
export async function endLapsedBrowserCameraBroadcast(force = false): Promise<void> {
  const nowMs = Date.now();
  if (!force && nowMs - lastLeaseCheck < LEASE_CHECK_INTERVAL_MS) return;
  lastLeaseCheck = nowMs;
  const state = await ensureLiveState();
  if (state.publish_mode !== "browser_camera" || !state.publisher_session_id) return;
  if ((state.publisher_session_expires_at ?? 0) > nowMs) return;
  const wasLive = state.is_live;
  await dbRun(
    `UPDATE live_stream_state SET is_live=?,current_state=?,active_source=?,playback_url=NULL,playback_status=?,publish_mode=?,publish_status=?,
       publish_error_message=?,publisher_session_id=NULL,publisher_channel=NULL,publisher_session_expires_at=NULL,publisher_user_id=NULL,updated_at=?
     WHERE id=? AND publisher_session_id=? AND (publisher_session_expires_at IS NULL OR publisher_session_expires_at<=?)`,
    [
      hasConfiguredProductionDatabase() ? false : 0, "offline", "offline", "unconfigured", "none", "offline",
      wasLive ? `The owner camera stopped responding for ${PUBLISHER_LEASE_MS / 1000} seconds, so the broadcast ended automatically.` : null,
      new Date(nowMs).toISOString(), LIVE_STREAM_STATE_ID, state.publisher_session_id, nowMs,
    ],
  );
  if (!wasLive) return;
  const session = await findActiveSessionRow();
  if (session) await endSessionRow(session, Number(session.host_user_id) || null, { reason: "publisher-heartbeat-lost" });
}

function hashInviteToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

/** The guest page is still open: keeps the spot of this user's active guest entry. Writes at most every 15 seconds. */
export async function keepGuestSpot(userId: number) {
  const now = Date.now();
  await dbRun(
    `UPDATE live_session_participants SET updated_at=?
      WHERE user_id=? AND role=? AND status IN (?,?,?) AND updated_at<?
        AND session_id IN (SELECT id FROM live_sessions WHERE status IN (?,?,?))`,
    [now, userId, "guest", ...ACTIVE_PARTICIPANT_STATUSES, now - GUEST_CHECK_IN_MS, ...ACTIVE_SESSION_STATUSES],
  );
}

/** Frees the spots of guests whose page went silent. Runs on the reads viewers and the owner poll. */
async function releaseSilentGuests(force = false) {
  const now = Date.now();
  if (now - instanceStartedAt < GUEST_CHECK_IN_MS || (!force && now - lastGuestCheck < GUEST_CHECK_INTERVAL_MS)) return;
  lastGuestCheck = now;
  const released = await dbAll<DbRow>(
    `UPDATE live_session_participants SET status=?,left_at=?,updated_at=?
      WHERE role=? AND status IN (?,?,?) AND updated_at<?
        AND session_id IN (SELECT id FROM live_sessions WHERE status IN (?,?,?))
      RETURNING id,session_id,user_id,admitted_at`,
    ["left", now, now, "guest", ...ACTIVE_PARTICIPANT_STATUSES, now - GUEST_SILENCE_MS, ...ACTIVE_SESSION_STATUSES],
  );
  for (const guest of released) await publishLiveEvent(String(guest.session_id), guest.admitted_at == null ? "live.guest.cancelled" : "live.guest.left", guest.user_id == null ? null : Number(guest.user_id), String(guest.id), { reason: "connection-lost" });
}

async function releaseSilentGuestsQuietly() {
  await releaseSilentGuests().catch((error) => console.error("[live/session] silent guest check failed:", error));
}

async function inviteRow(token: string) {
  const hash = hashInviteToken(token);
  return dbGet<DbRow>(
    `SELECT i.*,s.title,s.status,s.host_user_id,s.media_architecture
       FROM live_session_invites i JOIN live_sessions s ON s.id=i.session_id
      WHERE i.token_hash=? AND i.revoked_at IS NULL AND i.expires_at>?`,
    [hash, Date.now()],
  );
}

export async function createGuestInvite(actorEmail: string, ttlSeconds = 30 * 60) {
  const session = await activeSessionRow();
  if (!session) throw new LiveSessionError("Start the broadcast before creating a guest invite.", 409);
  const host = await assertHost(session, actorEmail);
  const token = randomBytes(32).toString("base64url");
  const inviteId = randomUUID();
  const now = Date.now();
  const expiresAt = now + Math.max(60, Math.min(ttlSeconds, 4 * 60 * 60)) * 1000;
  await dbRun("INSERT INTO live_session_invites(id,session_id,created_by,token_hash,expires_at,created_at) VALUES(?,?,?,?,?,?)", [inviteId, session.id, host.id, hashInviteToken(token), expiresAt, now]);
  await publishLiveEvent(String(session.id), "live.guest.invite.created", host.id, null, { inviteId, expiresAt });
  return { inviteId, sessionId: session.id, token, expiresAt: new Date(expiresAt).toISOString(), guestMedia: guestMediaContract() };
}

export async function previewGuestInvite(token: string) {
  await ensureDatabaseSchema();
  const row = await inviteRow(token);
  if (!row) throw new LiveSessionError("This guest invite is invalid or expired.", 404);
  return { inviteId: String(row.id), sessionId: String(row.session_id), title: String(row.title), status: String(row.status), expiresAt: new Date(Number(row.expires_at)).toISOString(), guestMedia: guestMediaContract() };
}

/** Invites and viewers' own requests both land here: one waiting entry per person, reused when they come back. Waiting
    takes no stage spot; admitGuest checks the limit. */
async function placeGuestRequest(sessionId: string, userId: number, inviteId?: string) {
  await releaseSilentGuests(true);
  const user = await dbGet<{ handle: string; name: string }>("SELECT handle,name FROM users WHERE id=?", [userId]);
  if (!user) throw new LiveSessionError("Guest account is unavailable.", 401);
  if (await dbGet("SELECT user_id FROM live_chat_blocks WHERE user_id=?", [userId])) throw new LiveSessionError("You can't ask to join this live.", 403);
  let participantId = "";
  await dbTransaction(async () => {
    await lockGuests(sessionId);
    if (inviteId) {
      // A link belongs to the first person who uses it. They can come back with it until the host removes them.
      const [claimed] = await dbAll<DbRow>("UPDATE live_session_invites SET accepted_by=?,accepted_at=? WHERE id=? AND revoked_at IS NULL AND (accepted_at IS NULL OR accepted_by=?) RETURNING id", [userId, Date.now(), inviteId, userId]);
      if (!claimed) throw new LiveSessionError("This guest invite has already been used. Ask the host for a new one.", 409);
    }
    const prior = await dbGet<ParticipantRow>("SELECT * FROM live_session_participants WHERE session_id=? AND user_id=? AND role=? ORDER BY updated_at DESC LIMIT 1", [sessionId, userId, "guest"]);
    participantId = prior ? String(prior.id) : randomUUID();
    if (prior && ACTIVE_PARTICIPANT_STATUSES.includes(String(prior.status) as (typeof ACTIVE_PARTICIPANT_STATUSES)[number])) return;
    // A refusal here also undoes the claim above, so the link is not used up. An invited guest who left by themselves,
    // such as by reloading the page, comes straight back.
    const wait = inviteId && prior?.status === "left" ? 0 : askAgainInSeconds(prior);
    if (wait > 0) throw new LiveSessionError(`You can ask again in ${wait > 60 ? "2 minutes" : `${wait} seconds`}.`, 429);
    const waiting = await dbGet<{ count: number }>("SELECT COUNT(*) AS count FROM live_session_participants WHERE session_id=? AND role=? AND status=?", [sessionId, "guest", "requested"]);
    if (Number(waiting?.count || 0) >= MAX_WAITING_GUESTS) throw new LiveSessionError("The line to join is full right now. Try again in a few minutes.", 409);
    const now = Date.now();
    const mediaChannel = `sir-live-guest-${sessionId}-${participantId}`;
    if (prior) {
      await dbRun("UPDATE live_session_participants SET status=?,display_name=?,media_channel=?,audio_muted=?,video_muted=?,requested_at=?,admitted_at=NULL,connected_at=NULL,left_at=NULL,removed_at=NULL,updated_at=? WHERE id=?", ["requested", user.name || user.handle, mediaChannel, dbBool(false), dbBool(false), now, now, participantId]);
    } else {
      await dbRun("INSERT INTO live_session_participants(id,session_id,user_id,role,status,display_name,media_channel,requested_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)", [participantId, sessionId, userId, "guest", "requested", user.name || user.handle, mediaChannel, now, now]);
    }
    await publishLiveEvent(sessionId, "live.guest.requested", userId, participantId, { displayName: user.name || user.handle });
  });
  const participant = await dbGet<ParticipantRow>("SELECT p.*,u.handle,u.name FROM live_session_participants p LEFT JOIN users u ON u.id=p.user_id WHERE p.id=?", [participantId]);
  return participantFromRow(participant!);
}

export async function requestGuestJoin(token: string, userId: number) {
  const row = await inviteRow(token);
  if (!row) throw new LiveSessionError("This guest invite is invalid or expired.", 404);
  if (!["starting", "live"].includes(String(row.status))) throw new LiveSessionError("This broadcast is no longer accepting guests.", 409);
  if (Number(row.host_user_id) === userId) throw new LiveSessionError("The host cannot join as a guest.", 400);
  const participant = await placeGuestRequest(String(row.session_id), userId, String(row.id));
  return { participant, sessionId: String(row.session_id), guestMedia: guestMediaContract() };
}

/** Seconds before a viewer whose last request ended may ask again: longer when the host said no. */
function askAgainInSeconds(prior: ParticipantRow | null) {
  if (!prior) return 0;
  const status = String(prior.status);
  const ended = Number(prior.removed_at || prior.left_at || 0);
  const wait = ["declined", "removed"].includes(status) ? ASK_AGAIN_AFTER_NO_MS : status === "left" ? ASK_AGAIN_MS : 0;
  return ended && wait ? Math.max(0, Math.ceil((ended + wait - Date.now()) / 1000)) : 0;
}

/** A viewer asks to come on stage, without an invite. */
export async function askToJoin(userId: number) {
  const session = await activeSessionRow();
  if (!session || session.status !== "live") throw new LiveSessionError("The live has ended.", 409);
  if (Number(session.host_user_id) === userId) throw new LiveSessionError("You are the host.", 400);
  if (!await joinRequestsOpen()) throw new LiveSessionError("The host is not taking requests right now.", 409);
  await placeGuestRequest(String(session.id), userId);
}

/** Takes back a request, or gives up a spot not used yet. Someone already on stage leaves from the guest page. */
export async function cancelJoinRequest(userId: number) {
  const session = await activeSessionRow();
  if (!session) return;
  const now = Date.now();
  const [cancelled] = await dbAll<DbRow>("UPDATE live_session_participants SET status=?,left_at=?,updated_at=? WHERE session_id=? AND user_id=? AND role=? AND status IN (?,?) RETURNING id", ["left", now, now, session.id, userId, "guest", "requested", "admitted"]);
  if (cancelled) await publishLiveEvent(String(session.id), "live.guest.cancelled", userId, String(cancelled.id), {});
}

/** What the viewer's Request to join button shows. `checkIn` keeps a place in the queue, or on stage, while the page is
    open. Someone admitted who has not come on stage yet is not kept, so an unused spot frees itself. */
export async function joinRequestState(userId: number | null, checkIn = false) {
  await releaseSilentGuestsQuietly();
  const session = await activeSessionRow();
  const live = session?.status === "live";
  const mine = session && userId !== null
    ? await dbGet<ParticipantRow>("SELECT p.*,u.handle,u.name FROM live_session_participants p LEFT JOIN users u ON u.id=p.user_id WHERE p.session_id=? AND p.user_id=? AND p.role=? ORDER BY p.updated_at DESC LIMIT 1", [session.id, userId, "guest"])
    : null;
  const status = mine ? String(mine.status) : null;
  const active = status !== null && ACTIVE_PARTICIPANT_STATUSES.includes(status as (typeof ACTIVE_PARTICIPANT_STATUSES)[number]);
  if (checkIn && userId !== null && (status === "requested" || status === "connected")) await keepGuestSpot(userId);
  const ahead = status === "requested"
    ? await dbGet<{ count: number }>("SELECT COUNT(*) AS count FROM live_session_participants WHERE session_id=? AND role=? AND status=? AND requested_at<?", [session!.id, "guest", "requested", Number(mine!.requested_at)])
    : null;
  return {
    session: session ? { id: String(session.id), title: String(session.title), status: String(session.status) } : null,
    open: live && await joinRequestsOpen(),
    signedIn: userId !== null,
    status: active ? status as "requested" | "admitted" | "connected" : "none" as const,
    position: ahead ? Number(ahead.count || 0) + 1 : null,
    /* How the last request ended, so the page can say why it is gone. */
    ended: active || !status ? null : status as "left" | "removed" | "declined",
    askAgainIn: active ? 0 : askAgainInSeconds(mine),
    participant: active ? participantFromRow(mine!) : null,
  };
}

/** One change at a time to a broadcast's guests, so two admits cannot both take the last spot. */
async function lockGuests(sessionId: string) {
  if (hasConfiguredProductionDatabase()) await dbRun("SELECT pg_advisory_xact_lock(hashtext(?))", [`sir.live.guests.${sessionId}`]);
}

async function guestParticipant(participantId: string) {
  return dbGet<ParticipantRow>("SELECT p.*,u.handle,u.name,s.host_user_id,s.status AS session_status FROM live_session_participants p JOIN live_sessions s ON s.id=p.session_id LEFT JOIN users u ON u.id=p.user_id WHERE p.id=? AND p.role=?", [participantId, "guest"]);
}

export async function listOwnerParticipants(actorEmail: string) {
  await ensureDatabaseSchema();
  await releaseSilentGuestsQuietly();
  if (databaseMode() === "postgres") return listPostgresOwnerParticipants(actorEmail);
  const session = await activeSessionRow();
  if (!session) return { session: null, participants: [] as LiveParticipant[], guestMedia: guestMediaContract() };
  await assertHost(session, actorEmail);
  return { session: sessionFromRow(session), participants: await participantsFor(String(session.id), true), guestMedia: guestMediaContract() };
}

async function listPostgresOwnerParticipants(actorEmail: string) {
  await ensureDatabaseSchema();
  const row = await dbGet<DbRow>(`
    SELECT s.*,
      COALESCE(json_agg(json_build_object(
        'id',p.id,'session_id',p.session_id,'user_id',p.user_id,'handle',u.handle,'name',u.name,
        'role',p.role,'status',p.status,'display_name',p.display_name,'media_channel',p.media_channel,
        'audio_muted',p.audio_muted,'video_muted',p.video_muted,'requested_at',p.requested_at,
        'admitted_at',p.admitted_at,'connected_at',p.connected_at,'left_at',p.left_at,
        'removed_at',p.removed_at,'updated_at',p.updated_at
      ) ORDER BY CASE WHEN p.role='host' THEN 0 ELSE 1 END,p.requested_at ASC,p.updated_at ASC)
      FILTER (WHERE p.id IS NOT NULL), '[]'::json) AS participants_json
      FROM live_sessions s
      JOIN users host ON host.id=s.host_user_id AND LOWER(host.email)=LOWER(?)
      LEFT JOIN live_session_participants p ON p.session_id=s.id
      LEFT JOIN users u ON u.id=p.user_id
     WHERE s.status IN (?,?,?)
     GROUP BY s.id
     ORDER BY s.created_at DESC
     LIMIT 1
  `, [actorEmail, ...ACTIVE_SESSION_STATUSES]);
  if (!row) return { session: null, participants: [] as LiveParticipant[], guestMedia: guestMediaContract() };
  return {
    session: sessionFromRow(row),
    participants: parseRows(row.participants_json).map(participantFromRow),
    guestMedia: guestMediaContract(),
  };
}

export async function admitGuest(actorEmail: string, participantId: string) {
  const participant = await guestParticipant(participantId);
  if (!participant) throw new LiveSessionError("Guest request is unavailable.", 404);
  const host = await assertHost({ host_user_id: participant.host_user_id } as SessionRow, actorEmail);
  if (!ACTIVE_SESSION_STATUSES.includes(String(participant.session_status) as (typeof ACTIVE_SESSION_STATUSES)[number])) throw new LiveSessionError("The broadcast is no longer live.", 409);
  if (!["requested", "admitted"].includes(String(participant.status))) throw new LiveSessionError("Guest request is no longer pending.", 409);
  const sessionId = String(participant.session_id);
  await dbTransaction(async () => {
    await lockGuests(sessionId);
    const onStage = await dbGet<{ count: number }>("SELECT COUNT(*) AS count FROM live_session_participants WHERE session_id=? AND role=? AND status IN (?,?) AND id<>?", [sessionId, "guest", "admitted", "connected", participantId]);
    if (Number(onStage?.count || 0) >= MAX_LIVE_GUESTS) throw new LiveSessionError(`All ${MAX_LIVE_GUESTS} guest spots are taken. Remove a guest first.`, 409);
    const now = Date.now();
    const [admitted] = await dbAll<DbRow>("UPDATE live_session_participants SET status=?,admitted_at=COALESCE(admitted_at,?),updated_at=? WHERE id=? AND status IN (?,?) RETURNING id", ["admitted", now, now, participantId, "requested", "admitted"]);
    if (!admitted) throw new LiveSessionError("Guest request is no longer pending.", 409);
  });
  await publishLiveEvent(String(participant.session_id), "live.guest.admitted", host.id, participantId, { mediaChannel: String(participant.media_channel) });
  return participantFromRow((await guestParticipant(participantId))!);
}

export async function removeGuest(actorEmail: string, participantId: string) {
  const participant = await guestParticipant(participantId);
  if (!participant) throw new LiveSessionError("Guest participant is unavailable.", 404);
  const host = await assertHost({ host_user_id: participant.host_user_id } as SessionRow, actorEmail);
  if (!ACTIVE_SESSION_STATUSES.includes(String(participant.session_status) as (typeof ACTIVE_SESSION_STATUSES)[number])) throw new LiveSessionError("The broadcast is no longer live.", 409);
  if (!ACTIVE_PARTICIPANT_STATUSES.includes(String(participant.status) as (typeof ACTIVE_PARTICIPANT_STATUSES)[number])) return participantFromRow(participant);
  const now = Date.now();
  const waiting = participant.status === "requested";
  await dbTransaction(async () => {
    await lockGuests(String(participant.session_id));
    await dbRun("UPDATE live_session_participants SET status=?,removed_at=?,updated_at=? WHERE id=? AND status IN (?,?,?)", [waiting ? "declined" : "removed", now, now, participantId, ...ACTIVE_PARTICIPANT_STATUSES]);
    // Taken off the stage: the link they came in with stops working too.
    if (!waiting) await dbRun("UPDATE live_session_invites SET revoked_at=? WHERE session_id=? AND accepted_by=? AND revoked_at IS NULL", [now, participant.session_id, participant.user_id]);
  });
  await publishLiveEvent(String(participant.session_id), waiting ? "live.guest.declined" : "live.guest.removed", host.id, participantId, {});
  return participantFromRow((await guestParticipant(participantId))!);
}

export async function setGuestMute(actorEmail: string, participantId: string, muted: boolean) {
  const participant = await guestParticipant(participantId);
  if (!participant) throw new LiveSessionError("Guest participant is unavailable.", 404);
  const host = await assertHost({ host_user_id: participant.host_user_id } as SessionRow, actorEmail);
  if (!ACTIVE_SESSION_STATUSES.includes(String(participant.session_status) as (typeof ACTIVE_SESSION_STATUSES)[number])) throw new LiveSessionError("The broadcast is no longer live.", 409);
  if (!ACTIVE_PARTICIPANT_STATUSES.includes(String(participant.status) as (typeof ACTIVE_PARTICIPANT_STATUSES)[number])) throw new LiveSessionError("Guest is no longer connected to this broadcast.", 409);
  await dbRun("UPDATE live_session_participants SET audio_muted=?,updated_at=? WHERE id=?", [dbBool(muted), Date.now(), participantId]);
  await publishLiveEvent(String(participant.session_id), "live.guest.audio_mute_changed", host.id, participantId, { muted });
  return participantFromRow((await guestParticipant(participantId))!);
}

export async function updateGuestConnection(userId: number, participantId: string, clientId: string, connected: boolean) {
  const participant = await guestParticipant(participantId);
  if (!participant || Number(participant.user_id) !== userId) throw new LiveSessionError("Guest participant is unavailable.", 404);
  if (!ACTIVE_SESSION_STATUSES.includes(String(participant.session_status) as (typeof ACTIVE_SESSION_STATUSES)[number])) throw new LiveSessionError("The broadcast is no longer live.", 409);
  if (!["admitted", "connected"].includes(String(participant.status)) && connected) throw new LiveSessionError("The host has not admitted this guest.", 409);
  if (!connected && !ACTIVE_PARTICIPANT_STATUSES.includes(String(participant.status) as (typeof ACTIVE_PARTICIPANT_STATUSES)[number])) return participantFromRow(participant);
  const now = Date.now();
  await dbRun("UPDATE live_session_participants SET status=?,client_id=?,connected_at=CASE WHEN ? THEN COALESCE(connected_at,?) ELSE connected_at END,left_at=CASE WHEN ? THEN left_at ELSE ? END,updated_at=? WHERE id=?", [connected ? "connected" : "left", clientId.slice(0, 160), dbBool(connected), now, dbBool(connected), now, now, participantId]);
  await publishLiveEvent(String(participant.session_id), connected ? "live.guest.connected" : participant.status === "requested" ? "live.guest.cancelled" : "live.guest.left", userId, participantId, { clientId: clientId.slice(0, 160) });
  return participantFromRow((await guestParticipant(participantId))!);
}

export async function leaveGuest(userId: number, participantId: string) {
  return updateGuestConnection(userId, participantId, "guest-left", false);
}

export async function getChatSettings(sessionId: string): Promise<LiveChatSettings> {
  const row = await dbGet<DbRow>("SELECT * FROM live_session_chat_settings WHERE session_id=?", [sessionId]);
  return row ? chatSettingsFromRow(row, sessionId) : { sessionId, enabled: true, readOnly: false, slowModeSeconds: 0, blockedKeywords: [], revision: 0 };
}

export async function updateChatSettings(actorEmail: string, patch: Partial<Pick<LiveChatSettings, "enabled" | "readOnly" | "slowModeSeconds" | "blockedKeywords">>) {
  const active = await assertActiveLiveHost(actorEmail);
  const session = await sessionRowById(active.session.id);
  if (!session) throw new LiveSessionError("Live session is unavailable.", 404);
  const current = await getChatSettings(active.session.id);
  const next = {
    enabled: patch.enabled ?? current.enabled,
    readOnly: patch.readOnly ?? current.readOnly,
    slowModeSeconds: Math.max(0, Math.min(3600, Math.floor(patch.slowModeSeconds ?? current.slowModeSeconds))),
    blockedKeywords: (patch.blockedKeywords ?? current.blockedKeywords).map((item) => item.trim().toLowerCase()).filter(Boolean).slice(0, 100),
  };
  const now = Date.now();
  await dbRun("UPDATE live_session_chat_settings SET enabled=?,read_only=?,slow_mode_seconds=?,blocked_keywords=?,revision=revision+1,updated_at=?,updated_by=? WHERE session_id=?", [dbBool(next.enabled), dbBool(next.readOnly), next.slowModeSeconds, JSON.stringify(next.blockedKeywords), now, active.actor.id, session.id]);
  await publishLiveEvent(String(session.id), "live.chat.settings_changed", active.actor.id, null, next);
  return getChatSettings(String(session.id));
}

