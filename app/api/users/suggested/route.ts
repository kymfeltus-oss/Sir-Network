import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { dbAll, dbGet, DatabaseUnavailableError } from '@/lib/db';
import { executiveAccount } from '@/lib/executive/identity';
import { authRequired, handleError } from '@/lib/http';
import { blockedPair, hiddenAccount, testAccount } from '@/lib/suspension';

export const runtime = 'nodejs';

/* People to follow: Sir William and Kym first, for everyone, then other members. `new=1` leaves out those already followed
   or asked. Suspended and simulated accounts are never suggested. A member who turned personal suggestions off gets the most followed. */
export async function GET(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const params = new URL(request.url).searchParams;
    const privacy = await dbGet<{ personalized_recommendations: boolean | number }>('SELECT personalized_recommendations FROM user_privacy_preferences WHERE user_id=?', [user.id]);
    const personal = privacy ? Boolean(privacy.personalized_recommendations) : true;
    const executives = (await Promise.all([executiveAccount('sir-william'), executiveAccount('kym-feltus')]));
    const [william, kym] = executives.map(entry => entry?.id || 0);
    const limit = Math.min(20, Math.max(1, Math.trunc(Number(params.get('limit'))) || 20));
    const terms = (personal ? params.get('interests') || '' : '').split(',').map(item => item.trim().toLowerCase()).filter(Boolean).slice(0, 12);
    const interestMatch = terms.length ? terms.map(() => 'LOWER(COALESCE(u.interests,\'\')) LIKE ?').join(' OR ') : '1=0';
    const items = await dbAll<any>(`SELECT u.id,u.name,u.handle,u.avatar_url,u.bio,u.role,u.is_private,
      EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=? AND f.following_id=u.id) AS following,
      EXISTS(SELECT 1 FROM social_follow_requests r WHERE r.requester=? AND r.target=u.id AND r.status='pending') AS requested,
      EXISTS(SELECT 1 FROM channels ch WHERE ch.owner=u.id) AS creator,
      (SELECT COUNT(*) FROM follows f WHERE f.following_id=u.id AND NOT ${testAccount('f.follower_id')}) AS followers,
      (SELECT COUNT(*) FROM follows mutual WHERE mutual.following_id=u.id AND mutual.follower_id IN (SELECT following_id FROM follows WHERE follower_id=?)) AS mutuals
      FROM users u WHERE u.id<>? AND u.role<>'deleted' AND NOT ${hiddenAccount('u.id')} AND NOT ${blockedPair('u.id')}
      ${params.get('new') === '1' ? "AND NOT EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=? AND f.following_id=u.id) AND NOT EXISTS(SELECT 1 FROM social_follow_requests r WHERE r.requester=? AND r.target=u.id AND r.status='pending')" : ''}
      ORDER BY CASE WHEN u.id=? THEN 0 WHEN u.id=? THEN 1 ELSE 2 END, CASE WHEN ${interestMatch} THEN 1 ELSE 0 END DESC,${personal ? ' mutuals DESC,' : ''} creator DESC, followers DESC, u.id DESC LIMIT ?`, [user.id, user.id, user.id, user.id, user.id, user.id, ...(params.get('new') === '1' ? [user.id, user.id] : []), william, kym, ...terms.map(item => `%${item}%`), limit]);
    return NextResponse.json(items.map(item => ({ ...item, designation: executives.find(entry => entry?.id === Number(item.id))?.identity.designation || '', avatar_url: item.avatar_url || '', bio: item.bio || '', following: Boolean(item.following), requested: Boolean(item.requested), is_private: Boolean(item.is_private), creator: Boolean(item.creator), followers: Number(item.followers || 0), mutuals: Number(item.mutuals || 0) })));
  } catch (error) { if (error instanceof DatabaseUnavailableError) return NextResponse.json([], { status: 503 }); return handleError(error); }
}
