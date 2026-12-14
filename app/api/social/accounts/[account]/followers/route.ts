import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { dbAll, dbGet } from '@/lib/db';
import { handleError, jsonError } from '@/lib/http';
import { socialAccountPayload } from '@/lib/sir';

export const runtime = 'nodejs';

// GET /api/social/accounts/{uid}/followers (legacy social_account_followers): person follows plus channel follows.
export async function GET(request: Request, context: { params: Promise<{ account: string }> }) {
  try {
    const { account } = await context.params;
    const uid = Number(account);
    const viewer = await currentUser(request);
    const viewerId = Number(viewer?.id || 0);
    const target = Number.isInteger(uid) && uid > 0 ? await dbGet('SELECT id FROM users WHERE id=?', [uid]) : null;
    const channel = target ? await dbGet<{ id: number }>('SELECT id FROM channels WHERE owner=?', [uid]) : null;
    if (!target || !channel) return jsonError('Account unavailable.', 404);
    const rows = await dbAll('SELECT DISTINCT u.* FROM (SELECT follower_id AS id FROM follows WHERE following_id=? UNION SELECT f.user_id AS id FROM channel_follows f WHERE f.channel_id=?) ids JOIN users u ON u.id=ids.id WHERE NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=u.id) OR (b.blocked_id=? AND b.user_id=u.id)) ORDER BY u.handle', [uid, channel.id, viewerId, viewerId]);
    const items = [];
    for (const row of rows) items.push(await socialAccountPayload(row, viewer));
    return NextResponse.json({ items, next: null });
  } catch (error) { return handleError(error); }
}
