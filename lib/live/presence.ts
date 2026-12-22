import { databaseMode, dbGet, dbRun, ensureDatabaseSchema } from "@/lib/db";
import { audienceTrackingReady, recordPeakViewers, VISIT_CONFLICT_SQL } from "@/lib/live/audience";
import { getActiveLiveSession } from "@/lib/live/session";

/* Live viewer count. Each open /live tab sends a heartbeat every PRESENCE_HEARTBEAT_MS with a random per-tab id;
   a viewer counts while their last heartbeat is newer than PRESENCE_WINDOW_MS. No sign-in needed and no user
   lookup (a heartbeat must stay cheap). Anyone could inflate the number with fake ids: it is a display figure only. */

export const PRESENCE_HEARTBEAT_MS = 20_000;
const PRESENCE_WINDOW_MS = 50_000;
const PRESENCE_CLEANUP_MS = 10 * 60_000;
const VIEWER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class PresenceError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
    this.name = "PresenceError";
  }
}

export async function countLiveViewers(sessionId: string): Promise<number> {
  await ensureDatabaseSchema();
  if (!sessionId.trim()) return 0;
  const row = await dbGet<{ count: number | string }>("SELECT COUNT(*) AS count FROM live_viewer_presence WHERE session_id=? AND last_seen>?", [sessionId, Date.now() - PRESENCE_WINDOW_MS]);
  return Number(row?.count || 0);
}

/** Records one heartbeat for the active broadcast and returns the current viewer count. */
export async function recordViewerHeartbeat(viewerIdValue: unknown, leaving = false) {
  const viewerId = typeof viewerIdValue === "string" ? viewerIdValue.trim().toLowerCase() : "";
  if (!VIEWER_ID.test(viewerId)) throw new PresenceError("A valid viewer id is required.", 400);
  await ensureDatabaseSchema();
  // Watch time and peak viewers ride along with the heartbeat; without their tables the count works as before.
  const tracking = await audienceTrackingReady();
  if (databaseMode() === "postgres") return recordPostgresViewerHeartbeat(viewerId, leaving, tracking);

  const session = await getActiveLiveSession();
  if (!session || !["starting", "live"].includes(session.status)) return { live: false, sessionId: null, viewers: 0 };
  const now = Date.now();
  if (tracking) await dbRun(`INSERT INTO live_audience_visits(session_id,viewer_id,first_seen,last_seen) VALUES(?,?,?,?) ${VISIT_CONFLICT_SQL}`, [session.id, viewerId, now, now]);
  if (leaving) {
    await dbRun("DELETE FROM live_viewer_presence WHERE session_id=? AND viewer_id=?", [session.id, viewerId]);
  } else {
    await dbRun(
      "INSERT INTO live_viewer_presence(session_id,viewer_id,user_id,last_seen) VALUES(?,?,?,?) ON CONFLICT(session_id,viewer_id) DO UPDATE SET last_seen=excluded.last_seen",
      [session.id, viewerId, null, now],
    );
    // Occasional cleanup keeps the table small without a scheduled job.
    if (Math.random() < 0.02) await dbRun("DELETE FROM live_viewer_presence WHERE last_seen<?", [now - PRESENCE_CLEANUP_MS]).catch(() => undefined);
  }
  const viewers = await countLiveViewers(session.id);
  if (tracking && !leaving) await notePeak(session.id, viewers, now);
  return { live: true, sessionId: session.id, viewers };
}

/** The highest count this server has already stored per broadcast, so an unchanged peak costs no query. */
const storedPeaks = new Map<string, number>();
async function notePeak(sessionId: string, viewers: number, now: number) {
  if (viewers <= (storedPeaks.get(sessionId) ?? 0)) return;
  try {
    await recordPeakViewers(sessionId, viewers, now);
    if (storedPeaks.size > 20) storedPeaks.clear();
    storedPeaks.set(sessionId, viewers);
  } catch { /* The peak is a statistic: never fail a viewer's heartbeat over it. */ }
}

/** Viewer count for whichever broadcast is live now (0 when offline). */
export async function activeViewerCount() {
  await ensureDatabaseSchema();
  if (databaseMode() === "postgres") {
    const row = await dbGet<{ session_id: string; viewers: number | string }>(`
      SELECT s.id AS session_id, COUNT(p.viewer_id) AS viewers
        FROM live_sessions s
        LEFT JOIN live_viewer_presence p
          ON p.session_id=s.id AND p.last_seen>?
       WHERE s.status IN ('starting','live')
       GROUP BY s.id
       ORDER BY MAX(s.created_at) DESC
       LIMIT 1
    `, [Date.now() - PRESENCE_WINDOW_MS]);
    if (!row) return { live: false, sessionId: null, viewers: 0 };
    return { live: true, sessionId: String(row.session_id), viewers: Number(row.viewers || 0) };
  }
  const session = await getActiveLiveSession();
  if (!session || !["starting", "live"].includes(session.status)) return { live: false, sessionId: null, viewers: 0 };
  return { live: true, sessionId: session.id, viewers: await countLiveViewers(session.id) };
}

/** One Postgres statement handles the active-session lookup, heartbeat write/delete, visit tracking, and count. */
async function recordPostgresViewerHeartbeat(viewerId: string, leaving: boolean, tracking: boolean) {
  const now = Date.now();
  const visit = tracking ? `, visit AS (
      INSERT INTO live_audience_visits(session_id,viewer_id,first_seen,last_seen)
      SELECT active.id,?,?,? FROM active
      ${VISIT_CONFLICT_SQL}
    )` : "";
  const visitParams = tracking ? [viewerId, now, now] : [];
  if (leaving) {
    const row = await dbGet<{ session_id: string; viewers: number | string }>(`
      WITH active AS (
        SELECT id FROM live_sessions
         WHERE status IN ('starting','live')
         ORDER BY created_at DESC
         LIMIT 1
      ), removed AS (
        DELETE FROM live_viewer_presence p
         USING active a
         WHERE p.session_id=a.id AND p.viewer_id=?
         RETURNING p.session_id
      )${visit}
      SELECT active.id AS session_id,
             (SELECT COUNT(*) FROM live_viewer_presence p WHERE p.session_id=active.id AND p.last_seen>?) AS viewers
        FROM active
    `, [viewerId, ...visitParams, now - PRESENCE_WINDOW_MS]);
    if (!row) return { live: false, sessionId: null, viewers: 0 };
    return { live: true, sessionId: String(row.session_id), viewers: 0 };
  }

  const row = await dbGet<{ session_id: string; viewers: number | string; counted: boolean }>(`
    WITH active AS (
      SELECT id FROM live_sessions
       WHERE status IN ('starting','live')
       ORDER BY created_at DESC
       LIMIT 1
    ), heartbeat AS (
      INSERT INTO live_viewer_presence(session_id,viewer_id,user_id,last_seen)
      SELECT active.id,?,NULL,? FROM active
      ON CONFLICT(session_id,viewer_id) DO UPDATE SET last_seen=EXCLUDED.last_seen
      RETURNING session_id
    )${visit}
    SELECT active.id AS session_id,
           EXISTS(SELECT 1 FROM live_viewer_presence p WHERE p.session_id=active.id AND p.viewer_id=? AND p.last_seen>?) AS counted,
           (SELECT COUNT(*) FROM live_viewer_presence p WHERE p.session_id=active.id AND p.last_seen>?) AS viewers
      FROM active
  `, [viewerId, now, ...visitParams, viewerId, now - PRESENCE_WINDOW_MS, now - PRESENCE_WINDOW_MS]);
  if (!row) return { live: false, sessionId: null, viewers: 0 };
  // The count reads the table as it was before this statement, so a viewer who just arrived is not in it yet.
  if (tracking) await notePeak(String(row.session_id), Number(row.viewers || 0) + (row.counted ? 0 : 1), now);
  return { live: true, sessionId: String(row.session_id), viewers: Number(row.viewers || 0) };
}
