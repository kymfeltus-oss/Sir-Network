import 'server-only';

import { dbGet, type DbRow } from './db';
import { testAccount } from './suspension';
import type { accountCard } from './social';

/* The upper part of a profile: portrait, name, biography, counts and what the visitor may do. It works for any account
   and knows nothing about executive identities (lib/executive), so the same header can later serve every member.
   Badges, designations, signatures and other privileged parts are never added here. */

export type ProfileMetrics = { followers: number; following: number; likes: number };
export type ProfileHeaderData = {
  id: number; handle: string; name: string; bio: string; website: string; avatar: string;
  portrait: string | null;
  metrics: ProfileMetrics;
  viewer: { is_me: boolean; following: boolean; follow_request_pending: boolean; can_follow: boolean; can_message: boolean };
};

type Card = Awaited<ReturnType<typeof accountCard>>;

/** An extra of a profile (its likes, its banner). If it fails or takes too long it is left out, so it can never keep the
    profile itself from showing. Never for a check of who may see something: leaving that out would open it. */
export async function optional<T>(name: string, read: () => Promise<T>, limit = 2500): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('took too long')), limit); });
  try { return await Promise.race([read(), late]); } catch (error) {
    console.error(`[profile] ${name} left out:`, error instanceof Error ? error.message : error);
    return undefined;
  } finally { clearTimeout(timer); }
}

/** Likes from real people on what the account has published. */
export async function likesReceived(userId: number) {
  const row = await dbGet<{ count: number }>(`SELECT COUNT(*) AS count FROM actions a JOIN records r ON r.id=a.record_id JOIN users u ON u.id=a.user_id
      WHERE r.owner=? AND r.state='published' AND r.kind IN ('post','article','live') AND a.kind='like' AND NOT ${testAccount('u.id')}`, [userId]);
  return Number(row?.count || 0);
}

/** Real counts for the public: nothing an automated community account did is counted. */
export async function profileMetrics(userId: number): Promise<ProfileMetrics> {
  const [followers, following, likes] = await Promise.all([
    dbGet<{ count: number }>(`SELECT COUNT(*) AS count FROM (SELECT follower_id AS id FROM follows WHERE following_id=? UNION SELECT f.user_id AS id FROM channel_follows f JOIN channels ch ON ch.id=f.channel_id WHERE ch.owner=?) ids
      JOIN users u ON u.id=ids.id WHERE NOT ${testAccount('u.id')}`, [userId, userId]),
    dbGet<{ count: number }>(`SELECT COUNT(*) AS count FROM (SELECT following_id AS id FROM follows WHERE follower_id=? UNION SELECT ch.owner AS id FROM channel_follows f JOIN channels ch ON ch.id=f.channel_id WHERE f.user_id=?) ids WHERE NOT ${testAccount('ids.id')}`, [userId, userId]),
    likesReceived(userId)
  ]);
  return { followers: Number(followers?.count || 0), following: Number(following?.count || 0), likes };
}

/** Whether the account's own message setting lets this visitor write to it, the same rule canMessage() enforces on sending. */
async function acceptsMessagesFrom(accountId: number, viewerId: number) {
  if (!viewerId || viewerId === accountId) return false;
  const mode = (await dbGet<DbRow>('SELECT mode FROM message_preferences WHERE user_id=?', [accountId]))?.mode;
  if (mode === 'all') return true;
  return mode === 'following' && Boolean(await dbGet('SELECT 1 AS ok FROM follows WHERE follower_id=? AND following_id=?', [accountId, viewerId]));
}

/** `card` is the account as this visitor may see it (getProfileByHandle), which already applies blocks and privacy. */
export async function profileHeader(card: Card, viewerId: number, portrait: string | null = null): Promise<ProfileHeaderData> {
  const isMe = Boolean(viewerId) && viewerId === card.id;
  const [metrics, canMessage] = await Promise.all([profileMetrics(card.id), acceptsMessagesFrom(card.id, viewerId)]);
  return {
    id: card.id, handle: card.handle, name: card.name, bio: card.bio, website: card.website, avatar: card.avatar, portrait, metrics,
    viewer: { is_me: isMe, following: card.following, follow_request_pending: card.follow_request_pending, can_follow: Boolean(viewerId) && !isMe, can_message: canMessage }
  };
}
