import { NextResponse } from 'next/server';
import { currentUser, now } from '@/lib/auth';
import { dbGet, dbRun } from '@/lib/db';
import { authRequired, handleError, readJson } from '@/lib/http';
import { findRecord } from '@/lib/sir';

export const runtime = 'nodejs';

export async function POST(request: Request, context: { params: Promise<{ rid: string }> }) {
  try {
    const { rid } = await context.params;
    const recordId = Number(rid);
    const data = await readJson(request);
    const user = authRequired(await currentUser(request));
    const record = await findRecord(recordId, user);
    if (!record) throw new Error('Content unavailable.');
    const kind = String(data.kind || '');
    if (!['like', 'save', 'rsvp'].includes(kind)) throw new Error('Unknown action.');
    const existing = Boolean(await dbGet('SELECT 1 AS ok FROM actions WHERE user_id=? AND record_id=? AND kind=?', [user.id, recordId, kind]));
    const active = data.active === undefined ? !existing : data.active === true;
    if (active) await dbRun('INSERT INTO actions(user_id,record_id,kind,created) VALUES(?,?,?,?) ON CONFLICT DO NOTHING', [user.id, recordId, kind, now()]);
    else await dbRun('DELETE FROM actions WHERE user_id=? AND record_id=? AND kind=?', [user.id, recordId, kind]);
    return NextResponse.json({ active });
  } catch (error) { return handleError(error); }
}
