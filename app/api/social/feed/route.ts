import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { handleError } from '@/lib/http';
import { pageParams } from '@/lib/http';
import { listRecords } from '@/lib/sir';
import { listCircleRecords, publishDueSchedules, socialItemWithPoll, withOwnerProfiles } from '@/lib/social';

export const runtime = 'nodejs';

const VIEWS = ['all', 'following', 'trending', 'shorts', 'tea', 'stories', 'saved', 'mine', 'reposts', 'circle'];

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const view = params.get('view') || 'all';
    if (!VIEWS.includes(view)) throw new Error('Unknown social view.');
    const user = await currentUser(request);
    await publishDueSchedules();
    if (view === 'circle') {
      if (!user) throw new Error('Authentication required');
      const circleId = Number(params.get('circle') || 0);
      if (!circleId) throw new Error('A circle is required.');
      const { before, limit } = pageParams(request);
      const result = await listCircleRecords(user, circleId, before, limit);
      return NextResponse.json({ ...result, items: await withOwnerProfiles(result.items.filter(item => item !== null)) });
    }
    // View filters follow the legacy social_feed(): stories are posts with format 'story' and never mix into other views.
    const filter = view === 'stories' ? { kinds: ['post'], format: 'story' }
      : view === 'shorts' ? { kinds: ['post', 'article', 'live'], format: 'video' }
      : view === 'tea' ? { kind: 'article', excludeFormat: 'story' }
      : ['following', 'trending', 'saved', 'mine', 'reposts'].includes(view) ? { kinds: ['post', 'article', 'live'], excludeFormat: 'story' }
      : { kinds: ['post', 'article'], excludeFormat: 'story' };
    const scope = ['following', 'saved', 'mine', 'reposts'].includes(view) ? view : 'public';
    const { before, limit } = pageParams(request);
    const result = await listRecords(user, { ...filter, scope, q: params.get('q') || '', before, limit });
    const items = await withOwnerProfiles(await Promise.all(result.items.map(item => socialItemWithPoll(user, item))));
    return NextResponse.json({ items, next: result.next, has_more: result.has_more, limit: result.limit });
  } catch (error) { return handleError(error); }
}
