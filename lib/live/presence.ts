import { dbGet, dbRun, ensureDatabaseSchema } from "@/lib/db";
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
  await ensureDatabaseSchema();
  const viewerId = typeof viewerIdValue === "string" ? viewerIdValue.trim().toLowerCase() : "";
  if (!VIEWER_ID.test(viewerId)) throw new PresenceError("A valid viewer id is required.", 400);
  const session = await getActiveLiveSession();
  if (!session || !["starting", "live"].includes(session.status)) return { live: false, sessionId: null, viewers: 0 };
  const now = Date.now();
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
  return { live: true, sessionId: session.id, viewers: await countLiveViewers(session.id) };
}

/** Viewer count for whichever broadcast is live now (0 when offline). */
export async function activeViewerCount() {
  await ensureDatabaseSchema();
  const session = await getActiveLiveSession();
  if (!session || !["starting", "live"].includes(session.status)) return { live: false, sessionId: null, viewers: 0 };
  return { live: true, sessionId: session.id, viewers: await countLiveViewers(session.id) };
}
