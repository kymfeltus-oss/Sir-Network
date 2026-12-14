import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { dbAll, DatabaseUnavailableError } from '@/lib/db';
import { authRequired, handleError } from '@/lib/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const items = await dbAll<any>('SELECT u.id,u.name,u.handle,u.avatar_url,u.bio,u.role,EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=? AND f.following_id=u.id) AS following,EXISTS(SELECT 1 FROM channels ch WHERE ch.owner=u.id) AS creator,(SELECT COUNT(*) FROM follows f WHERE f.following_id=u.id) AS followers FROM users u WHERE u.id<>? ORDER BY creator DESC,u.id DESC LIMIT 20', [user.id, user.id]);
    return NextResponse.json(items.map(item => ({ ...item, avatar_url: item.avatar_url || '', bio: item.bio || '', following: Boolean(item.following), creator: Boolean(item.creator), followers: Number(item.followers || 0) })));
  } catch (error) { if (error instanceof DatabaseUnavailableError) return NextResponse.json([], { status: 503 }); return handleError(error); }
}
