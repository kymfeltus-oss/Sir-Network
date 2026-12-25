import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { dbAll, dbGet } from '@/lib/db';
import { handleError, jsonError } from '@/lib/http';
import { socialAccountPayload } from '@/lib/sir';
import { followListAccess } from '@/lib/social';

export const runtime = 'nodejs';

// GET /api/social/accounts/{uid}/followers (legacy social_account_followers): person follows plus channel follows.
export async function GET(request: Request, context: { params: Promise<{ account: string }> }) {
  try {
    const { account } = await context.params;
    const uid = Number(account);
    const viewer = await currentUser(request);
    const viewerId = Number(viewer?.id || 0);
    const target = Number.isInteger(uid) && uid > 0 ? await dbGet<{ id: number; is_private: boolean }>('SELECT id,is_private FROM users WHERE id=?', [uid]) : null;
    const access = target ? await followListAccess(target, viewer) : 'blocked';
    if (access === 'blocked') return jsonError('Account unavailable.', 404);
    if (access === 'private') return NextResponse.json({ items: [], next: null, private: true });
    const channel = await dbGet<{ id: number }>('SELECT id FROM channels WHERE owner=?', [uid]);
    const rows = await dbAll('SELECT DISTINCT u.* FROM (SELECT follower_id AS id FROM follows WHERE following_id=? UNION SELECT f.user_id AS id FROM channel_follows f WHERE f.channel_id=?) ids JOIN users u ON u.id=ids.id WHERE NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=u.id) OR (b.blocked_id=? AND b.user_id=u.id)) ORDER BY u.handle', [uid, channel?.id || 0, viewerId, viewerId]);
    const items = [];
    for (const row of rows) items.push(await socialAccountPayload(row, viewer));
    return NextResponse.json({ items, next: null });
  } catch (error) { return handleError(error); }
}
