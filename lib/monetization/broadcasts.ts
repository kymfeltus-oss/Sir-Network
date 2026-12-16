import { dbGet, dbInsert, dbRun, dbTransaction, ensureDatabaseSchema, type DbRow } from '@/lib/db';
import { now } from '@/lib/auth';
import { getActiveLiveSession } from '@/lib/live/session';
import type { LiveSession } from '@/lib/live/types';

export type OpenBroadcast = DbRow & {
  id: number;
  host_user_id: number | null;
  title: string;
  mode: string;
  started_at: number;
  ended_at: number | null;
  open_slot: string | null;
};

/** Return the monetization broadcast for a live-platform session. */
export async function broadcastIdForSession(session: LiveSession | null, create = true): Promise<number | null> {
  if (!session || !['starting', 'live'].includes(session.status)) return null;
  await ensureDatabaseSchema();
  const slot = `live-session:${session.id}`;
  const existing = await dbGet<{ id: number }>('SELECT id FROM live_broadcasts WHERE open_slot=? ORDER BY id DESC LIMIT 1', [slot]);
  if (existing) return Number(existing.id);
  if (!create) return null;

  const startedAt = new Date(session.startedAt).getTime();
  try {
    return await dbTransaction(async () => {
      const race = await dbGet<{ id: number }>('SELECT id FROM live_broadcasts WHERE open_slot=? ORDER BY id DESC LIMIT 1', [slot]);
      if (race) return Number(race.id);
      return dbInsert(
        'INSERT INTO live_broadcasts(host_user_id,title,mode,started_at,open_slot) VALUES(?,?,?,?,?)',
        [session.hostUserId, session.title, 'live_session', Number.isFinite(startedAt) ? startedAt : now(), slot],
      );
    });
  } catch (error) {
    const winner = await dbGet<{ id: number }>('SELECT id FROM live_broadcasts WHERE open_slot=? ORDER BY id DESC LIMIT 1', [slot]);
    if (winner) return Number(winner.id);
    throw error;
  }
}

/**
 * The live platform session is the source of truth for whether the room is on air.
 * This row is the monetization-specific foreign-key target. Codex 1's broadcast
 * lifecycle will create and close it explicitly; the lazy path keeps gifts usable
 * during the hand-off and is protected by the unique open_slot value.
 */
export async function getOpenBroadcast(): Promise<OpenBroadcast | null> {
  await ensureDatabaseSchema();
  const session = await getActiveLiveSession();
  const id = await broadcastIdForSession(session, true);
  return id == null ? null : dbGet<OpenBroadcast>('SELECT * FROM live_broadcasts WHERE id=?', [id]);
}

export async function currentBroadcastId() {
  const broadcast = await getOpenBroadcast();
  return broadcast ? Number(broadcast.id) : null;
}

export async function closeOpenBroadcast() {
  await ensureDatabaseSchema();
  await dbRun('UPDATE live_broadcasts SET ended_at=?,open_slot=NULL WHERE ended_at IS NULL AND open_slot IS NOT NULL', [now()]);
}

