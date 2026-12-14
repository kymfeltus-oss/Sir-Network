import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { dbAll, dbGet } from '@/lib/db';
import { handleError, jsonError } from '@/lib/http';
import { socialAccountPayload } from '@/lib/sir';

export const runtime = 'nodejs';

// GET /api/social/accounts/{uid}/following (legacy social_account_following): followed people plus followed channel owners.
export async function GET(request: Request, context: { params: Promise<{ account: string }> }) {
  try {
    const { account } = await context.params;
    const uid = Number(account);
    const viewer = await currentUser(request);
    if (!Number.isInteger(uid) || uid <= 0 || !await dbGet('SELECT id FROM users WHERE id=?', [uid])) return jsonError('Account unavailable.', 404);
    const rows = await dbAll('SELECT DISTINCT u.* FROM (SELECT following_id AS id FROM follows WHERE follower_id=? UNION SELECT ch.owner AS id FROM channel_follows f JOIN channels ch ON ch.id=f.channel_id WHERE f.user_id=?) ids JOIN users u ON u.id=ids.id WHERE NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=u.id) OR (b.blocked_id=? AND b.user_id=u.id)) ORDER BY u.handle', [uid, uid, uid, uid]);
    const items = [];
    for (const row of rows) items.push(await socialAccountPayload(row, viewer));
    return NextResponse.json({ items, next: null });
  } catch (error) { return handleError(error); }
}
