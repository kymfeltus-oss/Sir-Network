import { NextResponse } from 'next/server';
import { currentUser, now } from '@/lib/auth';
import { dbGet, dbRun, dbTransaction } from '@/lib/db';
import { authRequired, bool, handleError, readJson } from '@/lib/http';

export const runtime = 'nodejs';

export async function POST(request: Request, context: { params: Promise<{ userId: string }> }) {
  try {
    const { userId } = await context.params;
    const targetId = Number(userId);
    const user = authRequired(await currentUser(request));
    const data: Record<string, unknown> = await readJson(request).catch(() => ({} as Record<string, unknown>));
    const target = await dbGet<any>('SELECT id FROM users WHERE id=?', [targetId]);
    if (!target || targetId === Number(user.id)) throw new Error('Account unavailable.');
    const existing = Boolean(await dbGet('SELECT 1 AS ok FROM follows WHERE follower_id=? AND following_id=?', [user.id, targetId]));
    const desired = data.active === undefined ? !existing : bool(data.active, 'active');
    await dbTransaction(async () => {
      if (desired) await dbRun('INSERT INTO follows(follower_id,following_id) VALUES(?,?) ON CONFLICT DO NOTHING', [user.id, targetId]);
      else await dbRun('DELETE FROM follows WHERE follower_id=? AND following_id=?', [user.id, targetId]);
      await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [user.id, desired ? 'user.follow' : 'user.unfollow', targetId, now()]);
    });
    return NextResponse.json({ following: desired });
  } catch (error) { return handleError(error); }
}
