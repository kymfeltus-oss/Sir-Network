import { NextResponse } from 'next/server';
import { currentUser, now } from '@/lib/auth';
import { dbGet, dbRun, dbTransaction } from '@/lib/db';
import { authRequired, bool, handleError, jsonError, readJson } from '@/lib/http';
import { createNotice } from '@/lib/social';

export const runtime = 'nodejs';

// POST /api/social/accounts/{uid}/follow (legacy social_account_follow): follows the person and their channel together.
export async function POST(request: Request, context: { params: Promise<{ account: string }> }) {
  try {
    const { account } = await context.params;
    const data = await readJson(request);
    const active = bool(data.active, 'active');
    const user = authRequired(await currentUser(request));
    const target = /^\d+$/.test(account) ? await dbGet<{ id: number; is_private: boolean }>('SELECT id,is_private FROM users WHERE id=?', [Number(account)]) : await dbGet<{ id: number; is_private: boolean }>('SELECT id,is_private FROM users WHERE LOWER(handle)=LOWER(?)', [account]);
    const uid = Number(target?.id || 0);
    const channel = target ? await dbGet<{ id: number }>('SELECT id FROM channels WHERE owner=?', [uid]) : null;
    if (!target || !uid || uid === Number(user.id)) return jsonError('Account unavailable.', 404);
    if (await dbGet('SELECT 1 AS ok FROM blocks WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)', [user.id, uid, uid, user.id])) return jsonError('Account unavailable.', 404);
    await dbTransaction(async () => {
      if (active && target.is_private) {
        await dbRun('INSERT INTO social_follow_requests(requester,target,created,status) VALUES(?,?,?,?) ON CONFLICT(requester,target) DO UPDATE SET status=excluded.status,created=excluded.created', [user.id, uid, now(), 'pending']);
        await createNotice(uid, user.id, 'follow_request', uid);
      } else if (active) {
        await dbRun('INSERT INTO follows(follower_id,following_id) VALUES(?,?) ON CONFLICT DO NOTHING', [user.id, uid]);
        if (channel) await dbRun('INSERT INTO channel_follows(user_id,channel_id) VALUES(?,?) ON CONFLICT DO NOTHING', [user.id, channel.id]);
        await createNotice(uid, user.id, 'follow', uid);
      } else {
        await dbRun('DELETE FROM follows WHERE follower_id=? AND following_id=?', [user.id, uid]);
        if (channel) await dbRun('DELETE FROM channel_follows WHERE user_id=? AND channel_id=?', [user.id, channel.id]);
        await dbRun('DELETE FROM social_follow_requests WHERE requester=? AND target=?', [user.id, uid]);
      }
      await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [user.id, active ? 'user.follow' : 'user.unfollow', uid, now()]);
    });
    return NextResponse.json({ following: active && !Boolean(target.is_private), requested: active && Boolean(target.is_private) });
  } catch (error) { return handleError(error); }
}
