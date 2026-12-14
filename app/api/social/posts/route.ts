import { NextResponse } from 'next/server';
import { currentUser, now } from '@/lib/auth';
import { dbGet, dbRun } from '@/lib/db';
import { authRequired, handleError, readJson, safeUrl, text } from '@/lib/http';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const data = await readJson(request);
    const user = authRequired(await currentUser(request));
    const title = text(data.title, 'title', 160);
    const body = text(data.body, 'body', 20_000, false);
    const format = text(data.format || 'text', 'format', 20, false) || 'text';
    const visibility = text(data.visibility || 'public', 'visibility', 12, false) || 'public';
    const state = text(data.state || 'published', 'state', 12, false) || 'published';
    const extra = { format, media: safeUrl(data.media), source: safeUrl(data.source), options: Array.isArray(data.options) ? data.options.slice(0, 4) : [] };
    await dbRun('INSERT INTO records(kind,owner,title,body,extra,visibility,state,created,updated) VALUES(?,?,?,?,?,?,?,?,?)', ['post', user.id, title, body, JSON.stringify(extra), visibility, state, now(), now()]);
    const row = await dbGet<any>('SELECT id FROM records WHERE owner=? ORDER BY id DESC LIMIT 1', [user.id]);
    return NextResponse.json({ id: Number(row?.id || 0), ok: true }, { status: 201 });
  } catch (error) { return handleError(error); }
}
