import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { dbGet } from '@/lib/db';
import { authRequired, handleError } from '@/lib/http';
import { blockedPair } from '@/lib/suspension';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const messages = await dbGet<{ count: number }>(`SELECT COUNT(*) AS count FROM direct_messages WHERE recipient=? AND read_at IS NULL AND NOT removed AND NOT ${blockedPair('sender')}`, [user.id, user.id, user.id]);
    const notifications = await dbGet<{ count: number }>(`SELECT COUNT(*) AS count FROM social_notices WHERE recipient=? AND read_at IS NULL AND NOT ${blockedPair('actor')}`, [user.id, user.id, user.id]);
    const followRequests = 0;
    return NextResponse.json({ messages: Number(messages?.count || 0), notifications: Number(notifications?.count || 0), follow_requests: followRequests });
  } catch (error) { return handleError(error); }
}
