import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { dbAll, DatabaseUnavailableError } from '@/lib/db';
import { authRequired, handleError } from '@/lib/http';
import { blockedPair, suspendedAccount } from '@/lib/suspension';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const terms = (new URL(request.url).searchParams.get('interests') || '').split(',').map(item => item.trim().toLowerCase()).filter(Boolean).slice(0, 12);
    const interestMatch = terms.length ? terms.map(() => 'LOWER(COALESCE(u.interests,\'\')) LIKE ?').join(' OR ') : '0';
    const items = await dbAll<any>(`SELECT u.id,u.name,u.handle,u.avatar_url,u.bio,u.role,u.is_private,
      EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=? AND f.following_id=u.id) AS following,
      EXISTS(SELECT 1 FROM social_follow_requests r WHERE r.requester=? AND r.target=u.id AND r.status='pending') AS requested,
      EXISTS(SELECT 1 FROM channels ch WHERE ch.owner=u.id) AS creator,
      (SELECT COUNT(*) FROM follows f WHERE f.following_id=u.id) AS followers,
      (SELECT COUNT(*) FROM follows mutual WHERE mutual.following_id=u.id AND mutual.follower_id IN (SELECT following_id FROM follows WHERE follower_id=?)) AS mutuals
      FROM users u WHERE u.id<>? AND u.role<>'deleted' AND NOT ${suspendedAccount('u.id')} AND NOT ${blockedPair('u.id')}
      ORDER BY CASE WHEN ${interestMatch} THEN 1 ELSE 0 END DESC, mutuals DESC, creator DESC, followers DESC, u.id DESC LIMIT 20`, [user.id, user.id, user.id, user.id, user.id, user.id, ...terms.map(item => `%${item}%`)]);
    return NextResponse.json(items.map(item => ({ ...item, avatar_url: item.avatar_url || '', bio: item.bio || '', following: Boolean(item.following), requested: Boolean(item.requested), is_private: Boolean(item.is_private), creator: Boolean(item.creator), followers: Number(item.followers || 0), mutuals: Number(item.mutuals || 0) })));
  } catch (error) { if (error instanceof DatabaseUnavailableError) return NextResponse.json([], { status: 503 }); return handleError(error); }
}
