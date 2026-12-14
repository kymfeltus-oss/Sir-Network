import { NextResponse } from 'next/server';
import { currentUser, now } from '@/lib/auth';
import { dbGet, dbRun, dbTransaction } from '@/lib/db';
import { authRequired, bool, handleError, jsonError, readJson } from '@/lib/http';

export const runtime = 'nodejs';

// POST /api/social/accounts/{uid}/follow (legacy social_account_follow): follows the person and their channel together.
export async function POST(request: Request, context: { params: Promise<{ account: string }> }) {
  try {
    const { account } = await context.params;
    const uid = Number(account);
    const data = await readJson(request);
    const active = bool(data.active, 'active');
    const user = authRequired(await currentUser(request));
    const target = Number.isInteger(uid) && uid > 0 ? await dbGet('SELECT id FROM users WHERE id=?', [uid]) : null;
    const channel = target ? await dbGet<{ id: number }>('SELECT id FROM channels WHERE owner=?', [uid]) : null;
    if (!target || !channel || uid === Number(user.id)) return jsonError('Account unavailable.', 404);
    if (await dbGet('SELECT 1 AS ok FROM blocks WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)', [user.id, uid, uid, user.id])) return jsonError('Account unavailable.', 404);
    await dbTransaction(async () => {
      if (active) {
        await dbRun('INSERT INTO follows(follower_id,following_id) VALUES(?,?) ON CONFLICT DO NOTHING', [user.id, uid]);
        await dbRun('INSERT INTO channel_follows(user_id,channel_id) VALUES(?,?) ON CONFLICT DO NOTHING', [user.id, channel.id]);
      } else {
        await dbRun('DELETE FROM follows WHERE follower_id=? AND following_id=?', [user.id, uid]);
        await dbRun('DELETE FROM channel_follows WHERE user_id=? AND channel_id=?', [user.id, channel.id]);
      }
      await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [user.id, active ? 'user.follow' : 'user.unfollow', uid, now()]);
    });
    return NextResponse.json({ following: active, requested: false });
  } catch (error) { return handleError(error); }
}
