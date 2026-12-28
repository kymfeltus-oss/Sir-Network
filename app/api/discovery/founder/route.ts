import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { testAccount } from '@/lib/suspension';
import { DatabaseUnavailableError } from '@/lib/db';
import { listChannels } from '@/lib/sir';
import { dbGet } from '@/lib/db';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const raw = process.env.SIR_FOUNDER_CHANNEL_ID || '';
    const channelId = Number(raw);
    const user = await currentUser(request);
    const row = Number.isInteger(channelId) && channelId > 0 ? await dbGet<any>(`SELECT ch.*,(SELECT COUNT(*) FROM channel_follows f WHERE f.channel_id=ch.id AND NOT ${testAccount('f.user_id')}) + (SELECT COUNT(*) FROM follows f WHERE f.following_id=ch.owner AND NOT ${testAccount('f.follower_id')}) AS followers,(EXISTS(SELECT 1 FROM channel_follows f WHERE f.user_id=? AND f.channel_id=ch.id) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=? AND f.following_id=ch.owner)) AS following FROM channels ch WHERE ch.id=?`, [user?.id || 0, user?.id || 0, channelId]) : null;
    return NextResponse.json({ channel: row ? { ...row, followers: Number(row.followers || 0), following: Boolean(row.following) } : null });
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) return NextResponse.json({ channel: null });
    throw error;
  }
}
