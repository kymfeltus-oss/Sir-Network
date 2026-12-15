import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { dbGet } from '@/lib/db';
import { handleError, jsonError, pageParams } from '@/lib/http';
import { listRecords, socialItem } from '@/lib/sir';

export const runtime = 'nodejs';

// GET /api/social/accounts/{handle}/posts (legacy social_account_posts): published posts, articles and broadcasts, no Stories.
export async function GET(request: Request, context: { params: Promise<{ account: string }> }) {
  try {
    const { account } = await context.params;
    const params = new URL(request.url).searchParams;
    const { before, limit } = pageParams(request, 18, 30);
    const viewer = await currentUser(request);
    const target = await dbGet<{ id: number; is_private: boolean }>('SELECT id,is_private FROM users WHERE LOWER(handle)=LOWER(?)', [account.slice(0, 60)]);
    if (!target) return jsonError('Account unavailable.', 404);
    if (target.is_private && Number(viewer?.id || 0) !== Number(target.id) && !await dbGet('SELECT 1 AS ok FROM follows WHERE follower_id=? AND following_id=?', [viewer?.id || 0, target.id])) {
      return NextResponse.json({ items: [], next: null, has_more: false, limit, private: true });
    }
    const reels = params.get('format') === 'reel';
    const result = await listRecords(viewer, { kinds: ['post', 'article', 'live'], ...(reels ? { format: 'reel' } : { excludeFormat: 'story' }), owner: Number(target.id), scope: 'public', before, limit });
    return NextResponse.json({ items: result.items.map(socialItem), next: result.next, has_more: result.has_more, limit: result.limit });
  } catch (error) { return handleError(error); }
}
