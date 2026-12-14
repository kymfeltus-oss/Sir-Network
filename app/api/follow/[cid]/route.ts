import { NextResponse } from 'next/server';
import { currentUser, now } from '@/lib/auth';
import { dbGet, dbRun, dbTransaction } from '@/lib/db';
import { authRequired, bool, handleError, readJson } from '@/lib/http';

export const runtime = 'nodejs';

export async function POST(request: Request, context: { params: Promise<{ cid: string }> }) {
  try {
    const { cid } = await context.params;
    const channelId = Number(cid);
    const user = authRequired(await currentUser(request));
    const data: Record<string, unknown> = await readJson(request).catch(() => ({} as Record<string, unknown>));
    const channel = await dbGet<any>('SELECT * FROM channels WHERE id=?', [channelId]);
    if (!channel) throw new Error('Channel not found.');
    if (Number(channel.owner) === Number(user.id)) throw new Error('Cannot follow your own channel.');
    const existing = Boolean(await dbGet('SELECT 1 AS ok FROM channel_follows WHERE user_id=? AND channel_id=?', [user.id, channelId]));
    const desired = data.active === undefined ? !existing : bool(data.active, 'active');
    await dbTransaction(async () => {
      if (desired) await dbRun('INSERT INTO channel_follows(user_id,channel_id) VALUES(?,?) ON CONFLICT DO NOTHING', [user.id, channelId]);
      else await dbRun('DELETE FROM channel_follows WHERE user_id=? AND channel_id=?', [user.id, channelId]);
      await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [user.id, desired ? 'channel.follow' : 'channel.unfollow', channelId, now()]);
    });
    return NextResponse.json({ following: desired });
  } catch (error) { return handleError(error); }
}
