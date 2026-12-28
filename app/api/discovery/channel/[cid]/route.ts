import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { testAccount } from '@/lib/suspension';
import { dbGet, DatabaseUnavailableError } from '@/lib/db';
import { handleError } from '@/lib/http';
import { listChannels } from '@/lib/sir';

export const runtime = 'nodejs';

export async function GET(request: Request, context: { params: Promise<{ cid: string }> }) {
  try {
    const { cid } = await context.params;
    const channelId = Number(cid);
    if (!Number.isSafeInteger(channelId) || channelId < 1) throw new Error('Creator unavailable.');
    const user = await currentUser(request);
    const row = await dbGet<any>(`SELECT ch.*,(SELECT COUNT(*) FROM channel_follows f WHERE f.channel_id=ch.id AND NOT ${testAccount('f.user_id')}) + (SELECT COUNT(*) FROM follows f WHERE f.following_id=ch.owner AND NOT ${testAccount('f.follower_id')}) AS followers,(EXISTS(SELECT 1 FROM channel_follows f WHERE f.user_id=? AND f.channel_id=ch.id) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=? AND f.following_id=ch.owner)) AS following FROM channels ch WHERE ch.id=?`, [user?.id || 0, user?.id || 0, channelId]);
    const item = row ? { ...row, followers: Number(row.followers || 0), following: Boolean(row.following) } : null;
    if (!item) throw new Error('Creator unavailable.');
    return NextResponse.json(item);
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) return NextResponse.json({ detail: 'Creator unavailable.' }, { status: 404 });
    return handleError(error);
  }
}
