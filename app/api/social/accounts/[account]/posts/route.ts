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
    const target = await dbGet<{ id: number }>('SELECT id FROM users WHERE LOWER(handle)=LOWER(?)', [account.slice(0, 60)]);
    if (!target) return jsonError('Account unavailable.', 404);
    const result = await listRecords(viewer, { kinds: ['post', 'article', 'live'], excludeFormat: 'story', owner: Number(target.id), scope: 'public', before, limit });
    return NextResponse.json({ items: result.items.map(socialItem), next: result.next, has_more: result.has_more, limit: result.limit });
  } catch (error) { return handleError(error); }
}
