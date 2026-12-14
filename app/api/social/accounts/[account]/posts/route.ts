import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { dbGet } from '@/lib/db';
import { handleError, jsonError } from '@/lib/http';
import { listRecords, socialItem } from '@/lib/sir';

export const runtime = 'nodejs';

// GET /api/social/accounts/{handle}/posts (legacy social_account_posts): published posts, articles and broadcasts, no Stories.
export async function GET(request: Request, context: { params: Promise<{ account: string }> }) {
  try {
    const { account } = await context.params;
    const params = new URL(request.url).searchParams;
    const before = Number(params.get('before') || 0);
    const limit = Number(params.get('limit') || 18);
    if (!Number.isInteger(before) || before < 0 || !Number.isInteger(limit) || limit < 1 || limit > 30) throw new Error('Invalid pagination.');
    const viewer = await currentUser(request);
    const target = await dbGet<{ id: number }>('SELECT id FROM users WHERE LOWER(handle)=LOWER(?)', [account.slice(0, 60)]);
    if (!target) return jsonError('Account unavailable.', 404);
    const result = await listRecords(viewer, { kinds: ['post', 'article', 'live'], excludeFormat: 'story', owner: Number(target.id), scope: 'public', before, limit });
    return NextResponse.json({ items: result.items.map(socialItem), next: result.next });
  } catch (error) { return handleError(error); }
}
