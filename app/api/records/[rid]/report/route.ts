import { NextResponse } from 'next/server';
import { currentUser, now } from '@/lib/auth';
import { dbRun } from '@/lib/db';
import { authRequired, handleError, jsonError, readJson, text } from '@/lib/http';
import { findRecord } from '@/lib/sir';

export const runtime = 'nodejs';

// POST /api/records/{rid}/report (legacy report): queues the item for /api/admin moderation.
export async function POST(request: Request, context: { params: Promise<{ rid: string }> }) {
  try {
    const { rid } = await context.params;
    const data = await readJson(request);
    const user = authRequired(await currentUser(request));
    const reason = text(data.reason, 'reason', 500);
    const record = await findRecord(Number(rid), user);
    if (!record) return jsonError('Content unavailable.', 404);
    await dbRun('INSERT INTO reports(reporter,record_id,reason,created) VALUES(?,?,?,?)', [user.id, record.id, reason, now()]);
    return NextResponse.json({ ok: true });
  } catch (error) { return handleError(error); }
}
