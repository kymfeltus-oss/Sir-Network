import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { dbGet, dbRun } from '@/lib/db';
import { handleError, readJson, safeUrl, text } from '@/lib/http';
import { authRequired } from '@/lib/http';
import { findRecord, recordOutput } from '@/lib/sir';

export const runtime = 'nodejs';

export async function GET(request: Request, context: { params: Promise<{ rid: string }> }) {
  try {
    const { rid } = await context.params;
    const record = await findRecord(Number(rid), await currentUser(request));
    if (!record || record.kind !== 'post') throw new Error('Content unavailable.');
    return NextResponse.json({ ...record, social: { record_id: record.id, format: record.extra.format || 'text', media: record.extra.media || '', source: record.extra.source || '' } });
  } catch (error) { return handleError(error); }
}

export async function PUT(request: Request, context: { params: Promise<{ rid: string }> }) {
  try {
    const { rid } = await context.params;
    const user = authRequired(await currentUser(request));
    const existing = await dbGet<any>('SELECT * FROM records WHERE id=? AND owner=? AND kind=\'post\'', [Number(rid), user.id]);
    if (!existing) throw new Error('Content unavailable.');
    const data = await readJson(request);
    const title = text(data.title, 'title', 160);
    const body = text(data.body, 'body', 20_000, false);
    const extra = { format: data.format || 'text', media: safeUrl(data.media), source: safeUrl(data.source) };
    await dbRun('UPDATE records SET title=?,body=?,extra=?,visibility=?,state=?,updated=? WHERE id=?', [title, body, JSON.stringify(extra), data.visibility || existing.visibility, data.state || existing.state, Math.floor(Date.now() / 1000), Number(rid)]);
    return NextResponse.json({ ok: true, id: Number(rid) });
  } catch (error) { return handleError(error); }
}
