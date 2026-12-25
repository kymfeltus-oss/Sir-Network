import { NextResponse } from 'next/server';
import { currentUser, now } from '@/lib/auth';
import { dbGet, dbRun, dbTransaction } from '@/lib/db';
import { authRequired, bool, handleError, readJson } from '@/lib/http';
import { createNotice, isBlocked } from '@/lib/social';

export const runtime = 'nodejs';

export async function POST(request: Request, context: { params: Promise<{ userId: string }> }) {
  try {
    const { userId } = await context.params;
    const targetId = Number(userId);
    const user = authRequired(await currentUser(request));
    const data: Record<string, unknown> = await readJson(request).catch(() => ({} as Record<string, unknown>));
    const target = await dbGet<{ id: number; is_private: boolean }>('SELECT id,is_private FROM users WHERE id=?', [targetId]);
    if (!target || targetId === Number(user.id) || await isBlocked(Number(user.id), targetId)) throw new Error('Account unavailable.');
    const existing = Boolean(await dbGet('SELECT 1 AS ok FROM follows WHERE follower_id=? AND following_id=?', [user.id, targetId]));
    const pending = Boolean(await dbGet("SELECT 1 AS ok FROM social_follow_requests WHERE requester=? AND target=? AND status='pending'", [user.id, targetId]));
    const desired = data.active === undefined ? !existing && !pending : bool(data.active, 'active');
    // A private account is asked first, as in /api/social/accounts/{id}/follow. Someone it already approved stays approved.
    const asks = desired && !existing && Boolean(target.is_private);
    await dbTransaction(async () => {
      if (asks) {
        await dbRun('INSERT INTO social_follow_requests(requester,target,created,status) VALUES(?,?,?,?) ON CONFLICT(requester,target) DO UPDATE SET status=excluded.status,created=excluded.created', [user.id, targetId, now(), 'pending']);
        if (!pending) await createNotice(targetId, Number(user.id), 'follow_request', targetId);
      } else if (desired) await dbRun('INSERT INTO follows(follower_id,following_id) VALUES(?,?) ON CONFLICT DO NOTHING', [user.id, targetId]);
      else {
        await dbRun('DELETE FROM follows WHERE follower_id=? AND following_id=?', [user.id, targetId]);
        await dbRun('DELETE FROM social_follow_requests WHERE requester=? AND target=?', [user.id, targetId]);
      }
      await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [user.id, desired ? 'user.follow' : 'user.unfollow', targetId, now()]);
    });
    return NextResponse.json({ following: desired && !asks, requested: asks });
  } catch (error) { return handleError(error); }
}
