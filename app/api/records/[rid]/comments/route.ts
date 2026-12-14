import { NextResponse } from 'next/server';
import { currentUser, now } from '@/lib/auth';
import { dbAll, dbRun } from '@/lib/db';
import { authRequired, handleError, readJson, text } from '@/lib/http';
import { findRecord } from '@/lib/sir';

export const runtime = 'nodejs';

export async function GET(request: Request, context: { params: Promise<{ rid: string }> }) {
  try {
    const { rid } = await context.params;
    const record = await findRecord(Number(rid), await currentUser(request));
    if (!record) throw new Error('Content unavailable.');
    return NextResponse.json(await dbAll('SELECT c.id,c.record_id,c.owner,c.body,c.created,u.name FROM comments c JOIN users u ON u.id=c.owner WHERE c.record_id=? AND c.hidden=0 ORDER BY c.id ASC LIMIT 100', [Number(rid)]));
  } catch (error) { return handleError(error); }
}

export async function POST(request: Request, context: { params: Promise<{ rid: string }> }) {
  try {
    const { rid } = await context.params;
    const data = await readJson(request);
    const user = authRequired(await currentUser(request));
    if (!await findRecord(Number(rid), user)) throw new Error('Content unavailable.');
    const body = text(data.body, 'body', 5000);
    await dbRun('INSERT INTO comments(record_id,owner,body,created) VALUES(?,?,?,?)', [Number(rid), user.id, body, now()]);
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) { return handleError(error); }
}
