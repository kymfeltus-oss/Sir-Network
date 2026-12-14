import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { DatabaseUnavailableError } from '@/lib/db';
import { handleError } from '@/lib/http';
import { listRecords, socialItem } from '@/lib/sir';

export const runtime = 'nodejs';

const VIEWS = ['all', 'following', 'trending', 'shorts', 'tea', 'stories', 'saved', 'mine', 'reposts', 'circle'];

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const view = params.get('view') || 'all';
    if (!VIEWS.includes(view)) throw new Error('Unknown social view.');
    // Circle feeds need social_circles, which is still a deferred migration route.
    if (view === 'circle') return NextResponse.json({ detail: 'This API route is mapped but deferred during the Next.js migration.' }, { status: 501 });
    const user = await currentUser(request);
    // View filters follow the legacy social_feed(): stories are posts with format 'story' and never mix into other views.
    const filter = view === 'stories' ? { kinds: ['post'], format: 'story' }
      : view === 'shorts' ? { kinds: ['post', 'article', 'live'], format: 'video' }
      : view === 'tea' ? { kind: 'article', excludeFormat: 'story' }
      : ['following', 'trending', 'saved', 'mine', 'reposts'].includes(view) ? { kinds: ['post', 'article', 'live'], excludeFormat: 'story' }
      : { kinds: ['post', 'article'], excludeFormat: 'story' };
    const scope = ['following', 'saved', 'mine', 'reposts'].includes(view) ? view : 'public';
    const result = await listRecords(user, { ...filter, scope, q: params.get('q') || '', before: Number(params.get('before') || 0), limit: Number(params.get('limit') || 24) });
    return NextResponse.json({ items: result.items.map(socialItem), next: result.next });
  } catch (error) { if (error instanceof DatabaseUnavailableError) return NextResponse.json({ items: [], next: null }); return handleError(error); }
}
