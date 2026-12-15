import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { authRequired, handleError, readJson } from '@/lib/http';
import { pageParams } from '@/lib/http';
import { createSocialRecord, socialItemWithPoll, socialRecord } from '@/lib/social';
import { listRecords } from '@/lib/sir';

export const runtime = 'nodejs';

// Legacy social post rules: known formats only, media formats need a media URL, Stories are public and immediate.
export function validateSocialPost(format: string, media: string, visibility: string, state: string) {
  if (!['text', 'photo', 'video', 'audio', 'poll', 'story', 'reel'].includes(format) || !['public', 'members', 'circle'].includes(visibility) || !['draft', 'published'].includes(state)) throw new Error('Invalid social content settings.');
  if (['photo', 'video', 'audio', 'story', 'reel'].includes(format) && !media) throw new Error('Upload media before publishing this format.');
  if (format === 'story' && (visibility !== 'public' || state !== 'published')) throw new Error('Stories publish publicly and immediately.');
}

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const user = await currentUser(request);
    const id = Number(params.get('id') || 0);
    if (id) {
      const item = await socialRecord(user, id);
      if (!item) return NextResponse.json({ error: 'Content unavailable.' }, { status: 404 });
      return NextResponse.json(item);
    }
    const { before, limit } = pageParams(request);
    const result = await listRecords(user, { kinds: ['post', 'article', 'live'], excludeFormat: 'story', scope: 'public', q: params.get('q') || '', before, limit });
    return NextResponse.json({ items: await Promise.all(result.items.map(item => socialItemWithPoll(user, item))), next: result.next, has_more: result.has_more, limit: result.limit });
  } catch (error) { return handleError(error); }
}

export async function POST(request: Request) {
  try {
    const data = await readJson(request);
    const user = authRequired(await currentUser(request));
    const result = await createSocialRecord(user, data);
    return NextResponse.json({ ...result, ok: true }, { status: 201 });
  } catch (error) { return handleError(error); }
}
