import { NextResponse } from 'next/server';
import { currentUser, now } from '@/lib/auth';
import { dbGet, dbRun, dbTransaction } from '@/lib/db';
import { authRequired, bool, handleError, readJson } from '@/lib/http';
import { findRecord, PUBLIC_KINDS } from '@/lib/sir';
import { createNotice } from '@/lib/social';

export const runtime = 'nodejs';

export async function POST(request: Request, context: { params: Promise<{ rid: string }> }) {
  try {
    const { rid } = await context.params;
    const recordId = Number(rid);
    const data = await readJson(request);
    const user = authRequired(await currentUser(request));
    const kind = String(data.kind || '');
    if (!['like', 'save', 'rsvp', 'repost'].includes(kind)) throw new Error('Unknown action.');
    const record = await findRecord(recordId, user);
    // Legacy action(): only published public content takes likes, saves, reposts and RSVPs.
    if (!record || !PUBLIC_KINDS.includes(record.kind) || record.state !== 'published') throw new Error('Content unavailable.');
    if (kind === 'rsvp' && record.kind !== 'event') throw new Error('Not an event.');
    const requestedActive = data.active === undefined ? undefined : bool(data.active, 'active');
    const active = await dbTransaction(async () => {
      const existing = Boolean(await dbGet('SELECT 1 AS ok FROM actions WHERE user_id=? AND record_id=? AND kind=?', [user.id, recordId, kind]));
      const desired = requestedActive === undefined ? !existing : requestedActive;
      if (desired) await dbRun('INSERT INTO actions(user_id,record_id,kind,created) VALUES(?,?,?,?) ON CONFLICT DO NOTHING', [user.id, recordId, kind, now()]);
      else await dbRun('DELETE FROM actions WHERE user_id=? AND record_id=? AND kind=?', [user.id, recordId, kind]);
      return desired;
    });
    if (active && ['like', 'repost', 'rsvp'].includes(kind)) await createNotice(Number(record.owner), user.id, kind, recordId);
    return NextResponse.json({ active });
  } catch (error) { return handleError(error); }
}
