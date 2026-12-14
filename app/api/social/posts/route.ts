import { NextResponse } from 'next/server';
import { currentUser, now } from '@/lib/auth';
import { dbGet, dbRun } from '@/lib/db';
import { authRequired, handleError, readJson, safeUrl, text } from '@/lib/http';

export const runtime = 'nodejs';

// Legacy social post rules: known formats only, media formats need a media URL, Stories are public and immediate.
export function validateSocialPost(format: string, media: string, visibility: string, state: string) {
  if (!['text', 'photo', 'video', 'audio', 'poll', 'story'].includes(format) || !['public', 'members'].includes(visibility) || !['draft', 'published'].includes(state)) throw new Error('Invalid social content settings.');
  // Poll voting (/api/social/posts/{id}/vote) is not migrated yet, so new polls are refused with a clear message.
  if (format === 'poll') throw new Error('Polls are not available yet.');
  if (['photo', 'video', 'audio', 'story'].includes(format) && !media) throw new Error('A direct HTTPS media URL is required.');
  if (format === 'story' && (visibility !== 'public' || state !== 'published')) throw new Error('Stories are public and publish immediately.');
}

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
    validateSocialPost(format, extra.media, visibility, state);
    await dbRun('INSERT INTO records(kind,owner,title,body,extra,visibility,state,created,updated) VALUES(?,?,?,?,?,?,?,?,?)', ['post', user.id, title, body, JSON.stringify(extra), visibility, state, now(), now()]);
    const row = await dbGet<any>('SELECT id FROM records WHERE owner=? ORDER BY id DESC LIMIT 1', [user.id]);
    return NextResponse.json({ id: Number(row?.id || 0), ok: true }, { status: 201 });
  } catch (error) { return handleError(error); }
}
