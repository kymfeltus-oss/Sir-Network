import { dbAll, dbGet, dbInsert, dbRun, dbTransaction, databaseMode, type DbRow } from './db';
import { type UserRow, now } from './auth';
import { ApiError } from './http';
import { mediaIdsOf, removeUnusedMedia } from './social-storage';
import { hiddenAccount, testAccount } from '@/lib/suspension';

export const LAUNCH = {
  title: 'SIR. NETWORK — Culture in Motion',
  date: '2026-12-13',
  founder: 'Sir William G. McCray III',
  time: null,
  location: 'SIR. NETWORK / Online',
  description: 'Welcome to SIR. NETWORK — a lively new home for Black church news, gospel conversation, culture, commentary, gossip, and the secular stories shaping the moment. Come for the insight, stay for the energy, and join the conversation.',
  editorial: 'Welcome to the conversation. Sir William G. McCray III brings a distinct voice to Black church news, gospel conversation, culture, commentary, gossip, and the secular stories shaping the moment. SIR. NETWORK is where the headlines, the fellowship, and the culture meet.',
  bio: 'Sir William G. McCray III is the founding personality of SIR. NETWORK. His full biography and official channel details are coming soon.'
};

export type ChannelRow = DbRow & {
  id: number;
  owner: number;
  name: string;
  handle: string;
  bio: string;
  category: string;
  created: number;
  followers?: number;
  following?: boolean | number;
};

export type RecordRow = DbRow & {
  id: number;
  kind: string;
  owner: number;
  channel_id: number | null;
  title: string;
  body: string;
  extra: string | Record<string, unknown>;
  visibility: string;
  state: string;
  created: number;
  updated: number;
  owner_name?: string;
};

export function parseExtra(value: unknown): Record<string, any> {
  if (value && typeof value === 'object') return value as Record<string, any>;
  try {
    const parsed = JSON.parse(String(value || '{}'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function channelOutput(row: ChannelRow, uid = 0) {
  return {
    ...row,
    followers: Number(row.followers || 0),
    following: Boolean(row.following)
  };
}

export function recordOutput(row: RecordRow, user: UserRow | null = null) {
  const myActions = [row.liked && 'like', row.saved && 'save', row.reposted && 'repost'].filter(Boolean) as string[];
  const likeCount = Number(row.likes || 0);
  const commentCount = Number(row.comments || 0);
  const repostCount = Number(row.reposts || 0);
  const viewerLiked = Boolean(row.liked);
  const viewerSaved = Boolean(row.saved);
  const viewerReposted = Boolean(row.reposted);
  return {
    ...row,
    extra: parseExtra(row.extra),
    owner_name: row.owner_name || '',
    owner_handle: String(row.owner_handle || ''),
    // Normalized names are the canonical contract. The legacy aliases below
    // remain for existing clients and are derived from the same projection.
    like_count: likeCount,
    comment_count: commentCount,
    repost_count: repostCount,
    viewer_liked: viewerLiked,
    viewer_saved: viewerSaved,
    viewer_reposted: viewerReposted,
    likes: likeCount,
    comments: commentCount,
    reposts: repostCount,
    liked: viewerLiked,
    saved: viewerSaved,
    reposted: viewerReposted,
    my_actions: myActions,
    owner: Number(row.owner),
    channel_id: row.channel_id == null ? null : Number(row.channel_id),
    created: Number(row.created),
    updated: Number(row.updated),
    can_edit: Boolean(user && Number(user.id) === Number(row.owner))
  };
}

export async function getChannelForUser(user: UserRow | null) {
  if (!user) return null;
  return dbGet<ChannelRow>('SELECT * FROM channels WHERE owner=?', [user.id]);
}

export async function getBrandForUser(user: UserRow | null) {
  if (!user) return null;
  return dbGet('SELECT * FROM brands WHERE owner=?', [user.id]);
}

export async function listChannels(user: UserRow | null, q = '', scope: 'public' | 'following' = 'public', limit = 24, before = 0) {
  const uid = user?.id || 0;
  const where = [
    'NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=ch.owner) OR (b.blocked_id=? AND b.user_id=ch.owner))',
    `NOT ${hiddenAccount('ch.owner')}`
  ];
  const params: unknown[] = [uid, uid];
  if (scope === 'following') {
    if (!user) throw new Error('Authentication required');
    where.push('(EXISTS (SELECT 1 FROM channel_follows f WHERE f.user_id=? AND f.channel_id=ch.id) OR EXISTS (SELECT 1 FROM follows f WHERE f.follower_id=? AND f.following_id=ch.owner))');
    params.push(uid, uid);
  }
  if (q.trim()) {
    where.push('(LOWER(ch.name) LIKE LOWER(?) OR LOWER(ch.handle) LIKE LOWER(?) OR LOWER(ch.category) LIKE LOWER(?))');
    const query = `%${q.trim().slice(0, 100)}%`;
    params.push(query, query, query);
  }
  if (before) {
    where.push('ch.id<?');
    params.push(before);
  }
  const pageLimit = Math.min(50, Math.max(1, limit || 20));
  params.push(pageLimit + 1);
  const rows = await dbAll<ChannelRow>(`SELECT ch.*, (SELECT COUNT(*) FROM channel_follows f WHERE f.channel_id=ch.id AND NOT ${testAccount('f.user_id')}) + (SELECT COUNT(*) FROM follows f WHERE f.following_id=ch.owner AND NOT ${testAccount('f.follower_id')}) AS followers, (EXISTS (SELECT 1 FROM channel_follows f WHERE f.user_id=? AND f.channel_id=ch.id) OR EXISTS (SELECT 1 FROM follows f WHERE f.follower_id=? AND f.following_id=ch.owner)) AS following FROM channels ch WHERE ${where.join(' AND ')} ORDER BY ch.id DESC LIMIT ?`, [uid, uid, ...params]);
  const items = rows.slice(0, pageLimit).map(row => channelOutput(row, uid));
  const hasMore = rows.length > pageLimit;
  return { items, next: hasMore ? Number(items.at(-1)?.id || 0) : null, has_more: hasMore, limit: pageLimit };
}

async function isEntitled(userId: number, channelId: number | null) {
  if (!channelId) return false;
  const row = await dbGet('SELECT 1 AS ok FROM entitlements e JOIN records t ON t.id=e.tier_id WHERE e.user_id=? AND e.expires>? AND t.channel_id=? AND t.kind=\'tier\' AND t.state=\'published\' LIMIT 1', [userId, now(), channelId]);
  return Boolean(row);
}

export const PUBLIC_KINDS = ['post', 'article', 'live', 'event', 'tier', 'product', 'giving', 'campaign'];

// Text value of a top-level key in records.extra (JSONB on Postgres, JSON text on SQLite).
export function extraText(key: string) {
  if (!/^[a-z_]+$/.test(key)) throw new Error('Invalid field.');
  return databaseMode() === 'postgres' ? `(r.extra->>'${key}')` : `CAST(json_extract(r.extra,'$.${key}') AS TEXT)`;
}

// Shared projection for record reads. Takes recordSelectParams(uid) before any WHERE params.
const RECORD_SELECT = `SELECT r.*,u.name AS owner_name,u.handle AS owner_handle,(SELECT COUNT(*) FROM actions a WHERE a.record_id=r.id AND a.kind='like' AND NOT ${testAccount('a.user_id')}) AS likes,(SELECT COUNT(*) FROM actions a WHERE a.record_id=r.id AND a.kind='repost' AND NOT ${testAccount('a.user_id')}) AS reposts,(SELECT COUNT(*) FROM comments m WHERE m.record_id=r.id AND NOT m.hidden AND NOT ${hiddenAccount('m.owner')} AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=m.owner) OR (b.blocked_id=? AND b.user_id=m.owner))) AS comments,EXISTS(SELECT 1 FROM actions a WHERE a.record_id=r.id AND a.user_id=? AND a.kind='like') AS liked,EXISTS(SELECT 1 FROM actions a WHERE a.record_id=r.id AND a.user_id=? AND a.kind='save') AS saved,EXISTS(SELECT 1 FROM actions a WHERE a.record_id=r.id AND a.user_id=? AND a.kind='repost') AS reposted FROM records r JOIN users u ON u.id=r.owner`;
const recordSelectParams = (uid: number) => [uid, uid, uid, uid, uid];

export async function listRecords(user: UserRow | null, options: { kind?: string; kinds?: string[]; format?: string; excludeFormat?: string; scope?: string; q?: string; channelId?: number; owner?: number; state?: string; before?: number; limit?: number } = {}) {
  const uid = user?.id || 0;
  const kind = options.kind || '';
  const scope = options.scope || 'public';
  const where = [
    'r.state <> \'archived\'',
    'NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=r.owner) OR (b.blocked_id=? AND b.user_id=r.owner))',
    `NOT ${hiddenAccount('r.owner')}`
  ];
  const params: unknown[] = [uid, uid];
  if (kind) {
    where.push('r.kind=?');
    params.push(kind);
  } else if (options.kinds?.length) {
    where.push(`r.kind IN (${options.kinds.map(() => '?').join(',')})`);
    params.push(...options.kinds);
  }
  if (options.format) {
    where.push(`COALESCE(${extraText('format')},'text')=?`);
    params.push(options.format);
    if (options.format === 'story') {
      where.push(`(COALESCE((SELECT sd.expires FROM social_details sd WHERE sd.record_id=r.id),0)=0 OR COALESCE((SELECT sd.expires FROM social_details sd WHERE sd.record_id=r.id),0)>?)`);
      params.push(now());
    }
  }
  if (options.excludeFormat) {
    where.push(`COALESCE(${extraText('format')},'text')<>?`);
    params.push(options.excludeFormat);
  }
  if (options.owner) {
    where.push('r.owner=?');
    params.push(options.owner);
  }
  if (options.state) {
    where.push('r.state=?');
    params.push(options.state);
  }
  if (options.channelId) {
    where.push('r.channel_id=?');
    params.push(options.channelId);
  }
  if (options.q?.trim()) {
    where.push('(r.title LIKE ? OR r.body LIKE ?)');
    const q = `%${options.q.trim().slice(0, 100)}%`;
    params.push(q, q);
  }
  if (scope === 'mine') {
    if (!user) throw new Error('Authentication required');
    where.push('r.owner=?');
    params.push(uid);
  } else if (scope === 'inbox') {
    if (!user) throw new Error('Authentication required');
    where.push(`r.kind='collab' AND ${extraText('target')}=?`);
    params.push(String(uid));
  } else {
    // public, following, saved and reposts only ever list published public kinds (legacy records()).
    where.push(`r.kind IN (${PUBLIC_KINDS.map(() => '?').join(',')}) AND r.state='published'`);
    params.push(...PUBLIC_KINDS);
    where.push("r.visibility <> 'circle'");
    where.push('(u.is_private IS NOT TRUE OR r.owner=? OR EXISTS (SELECT 1 FROM follows pf WHERE pf.follower_id=? AND pf.following_id=r.owner))');
    params.push(uid, uid);
    if (scope === 'following') {
      if (!user) throw new Error('Authentication required');
      where.push('(r.channel_id IN (SELECT channel_id FROM channel_follows WHERE user_id=?) OR r.owner IN (SELECT following_id FROM follows WHERE follower_id=?))');
      params.push(uid, uid);
    } else if (scope === 'saved' || scope === 'reposts') {
      if (!user) throw new Error('Authentication required');
      where.push('r.id IN (SELECT record_id FROM actions WHERE user_id=? AND kind=?)');
      params.push(uid, scope === 'saved' ? 'save' : 'repost');
    }
  }
  if (options.before) {
    where.push('r.id<?');
    params.push(options.before);
  }
  const limit = Math.min(50, Math.max(1, options.limit || 20));
  params.push(limit + 1);
  const rows = await dbAll<RecordRow>(`${RECORD_SELECT} WHERE ${where.join(' AND ')} ORDER BY r.id DESC LIMIT ?`, [...recordSelectParams(uid), ...params]);
  const visible: RecordRow[] = [];
  for (const row of rows) {
    if (row.visibility === 'members' && !(user && await isEntitled(user.id, row.channel_id))) continue;
    visible.push(row);
  }
  const items = visible.slice(0, limit).map(row => recordOutput(row, user));
  const hasMore = rows.length > limit || visible.length > limit;
  return { items, next: hasMore ? Number(items.at(-1)?.id || 0) : null, has_more: hasMore, limit };
}

export type CommentRow = DbRow & {
  id: number;
  record_id: number;
  owner: number;
  body: string;
  created: number;
  name?: string;
  handle?: string;
  avatar_url?: string;
};

export function commentOutput(row: CommentRow) {
  const created = Number(row.created || 0);
  return {
    id: Number(row.id),
    record_id: Number(row.record_id),
    author: {
      id: Number(row.owner),
      handle: String(row.handle || ''),
      name: String(row.name || ''),
      avatar: String(row.avatar_url || '')
    },
    body: String(row.body || ''),
    created_at: new Date(created * 1000).toISOString(),
    // Legacy comment fields remain available to the existing SPA.
    owner: Number(row.owner),
    name: String(row.name || ''),
    avatar: String(row.avatar_url || ''),
    created
  };
}

/** `log` is what the activity log says, when somebody who manages it for the owner deletes it (lib/executive/manager.ts). */
export async function deleteOwnedRecord(recordId: number, user: UserRow, expectedKind?: string, log = { actor: Number(user.id), action: 'owner.delete' }) {
  if (!Number.isSafeInteger(recordId) || recordId < 1) throw new ApiError('Invalid content.', 400);
  const record = await dbGet<{ id: number; owner: number; kind: string; state: string; extra: unknown }>('SELECT id,owner,kind,state,extra FROM records WHERE id=?', [recordId]);
  if (!record) throw new ApiError('Content unavailable.', 404);
  if (expectedKind && record.kind !== expectedKind) throw new ApiError('Content unavailable.', 404);
  if (Number(record.owner) !== Number(user.id)) throw new ApiError('Only the owner may delete this content.', 403);
  if (record.state === 'hidden') throw new ApiError('Moderator-enforced content cannot be deleted by the owner.', 403);
  if (record.state === 'archived') return { id: recordId, deleted: false, archived: true };

  // The log keeps every kind of number in object_id, members' too, so only entries about a post count.
  const evidence = await dbGet(
    "SELECT 1 AS present FROM reports WHERE record_id=? UNION ALL SELECT 1 AS present FROM audit WHERE object_id=? AND (action LIKE 'moderation.%' OR action LIKE 'discover_poll.%') LIMIT 1",
    [recordId, recordId]
  );

  const result = await dbTransaction(async () => {
    if (evidence) {
      await dbRun('UPDATE records SET state=?,updated=? WHERE id=? AND owner=?', ['archived', now(), recordId, user.id]);
      await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [log.actor, `${log.action}.archived`, recordId, now()]);
      return { id: recordId, deleted: false, archived: true };
    }

    // Remove non-FK relationship rows explicitly before the record delete;
    // comments/actions/highlights/details then cascade through records.
    await dbRun('DELETE FROM social_notices WHERE object_id=?', [recordId]);
    await dbRun('DELETE FROM social_highlight_items WHERE story_id=?', [recordId]);
    await dbRun('DELETE FROM social_schedule WHERE record_id=?', [recordId]);
    await dbRun('DELETE FROM social_story_views WHERE story_id=?', [recordId]);
    await dbRun('DELETE FROM social_votes WHERE record_id=?', [recordId]);
    await dbRun('DELETE FROM social_details WHERE record_id=?', [recordId]);
    await dbRun('DELETE FROM records WHERE id=? AND owner=?', [recordId, user.id]);
    await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [log.actor, log.action, recordId, now()]);
    return { id: recordId, deleted: true, archived: false };
  });
  // An archived post is kept as evidence, with its files.
  if (result.deleted) await removeUnusedMedia(mediaIdsOf(record.extra));
  return result;
}

/** Runs an owner's edit of a record. A post a moderator removed, or one kept as evidence, stays as it is, even if it is removed at the same moment. */
export async function updateOwnedRecord(recordId: number, user: UserRow, values: { kind: string; title: string; body: string; extra: string; visibility: string; state: string }) {
  const result = await dbRun("UPDATE records SET kind=?,title=?,body=?,extra=?,visibility=?,state=?,updated=? WHERE id=? AND owner=? AND state NOT IN ('hidden','archived')", [values.kind, values.title, values.body, values.extra, values.visibility, values.state, now(), recordId, user.id]) as { changes?: number | bigint; count?: number } | undefined;
  if (Number(result?.changes ?? result?.count ?? 0)) return;
  const record = await dbGet<{ state: string }>('SELECT state FROM records WHERE id=? AND owner=?', [recordId, user.id]);
  if (record?.state === 'hidden') throw new ApiError('A moderator removed this, so it can no longer be edited.', 403);
  throw new ApiError('Content unavailable.', 404);
}

// Mirrors the legacy access() rules: owners see their own records; a collab is visible only to
// its target; everything else must be a published public kind, not blocked, and entitled if members-only.
export async function findRecord(id: number, user: UserRow | null) {
  if (!Number.isInteger(id) || id <= 0) return null;
  const uid = Number(user?.id || 0);
  const direct = await dbGet<RecordRow>(`${RECORD_SELECT} WHERE r.id=?`, [...recordSelectParams(uid), id]);
  if (!direct || direct.state === 'archived') return null;
  if (Number(direct.owner) === uid && uid) return recordOutput(direct, user);
  if (direct.kind === 'collab') return uid && Number(parseExtra(direct.extra).target) === uid ? recordOutput(direct, user) : null;
  if (!PUBLIC_KINDS.includes(direct.kind) || direct.state !== 'published') return null;
  if (uid && await dbGet('SELECT 1 AS ok FROM blocks WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)', [uid, direct.owner, direct.owner, uid])) return null;
  const ownerPrivacy = await dbGet<{ is_private: boolean; suspended: number }>(`SELECT is_private,CASE WHEN ${hiddenAccount('users.id')} THEN 1 ELSE 0 END AS suspended FROM users WHERE id=?`, [direct.owner]);
  if (Number(ownerPrivacy?.suspended)) return null;
  if (ownerPrivacy?.is_private && (!uid || !await dbGet('SELECT 1 AS ok FROM follows WHERE follower_id=? AND following_id=?', [uid, direct.owner]))) return null;
  if (direct.visibility === 'circle') {
    const detail = await dbGet<{ circle_id: number | null }>('SELECT circle_id FROM social_details WHERE record_id=?', [direct.id]);
    if (!detail?.circle_id || !uid || !await dbGet('SELECT 1 AS ok FROM social_circle_members WHERE circle_id=? AND user_id=?', [detail.circle_id, uid])) return null;
  }
  if (direct.visibility === 'members' && !(user && await isEntitled(user.id, direct.channel_id))) return null;
  return recordOutput(direct, user);
}

// Social card shape the client reads (legacy social_out); avatars stay out of list payloads.
export function socialItem(item: ReturnType<typeof recordOutput>) {
  const extra = item.extra;
  const options = Array.isArray(extra.options) ? extra.options : [];
  const mediaIds = Array.isArray(extra.media_ids) ? extra.media_ids.map(value => String(value)) : (extra.media ? [String(extra.media)] : []);
  // votes/my_vote keep the legacy shape the poll renderer reads; poll voting is still a deferred route.
  return { ...item, social: { record_id: item.id, format: extra.format || 'text', media: extra.media || '', media_ids: mediaIds, source: extra.source || '', options, votes: options.map(() => 0), my_vote: null, viewed: false }, owner_avatar: '' };
}

// Legacy social_account_payload: one account card with follow state and UNION follower counts.
export async function socialAccountPayload(target: DbRow, viewer: UserRow | null) {
  const targetId = Number(target.id);
  const viewerId = Number(viewer?.id || 0);
  const channel = await dbGet<{ id: number }>('SELECT id FROM channels WHERE owner=?', [targetId]);
  const channelId = channel ? Number(channel.id) : null;
  const blocked = Boolean(viewerId && await dbGet('SELECT 1 AS ok FROM blocks WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)', [viewerId, targetId, targetId, viewerId]));
  const following = Boolean(viewerId && (await dbGet('SELECT 1 AS ok FROM follows WHERE follower_id=? AND following_id=?', [viewerId, targetId]) || (channelId && await dbGet('SELECT 1 AS ok FROM channel_follows WHERE user_id=? AND channel_id=?', [viewerId, channelId]))));
  const followRequestPending = Boolean(viewerId && await dbGet('SELECT 1 AS ok FROM social_follow_requests WHERE requester=? AND target=? AND status=?', [viewerId, targetId, 'pending']));
  const privateAccount = Boolean(target.is_private);
  const posts = await dbGet<{ count: number }>(`SELECT COUNT(*) AS count FROM records r WHERE r.owner=? AND r.state='published' AND r.kind IN ('post','article','live') AND COALESCE(${extraText('format')},'text')<>'story'`, [targetId]);
  const followers = await dbGet<{ count: number }>(`SELECT COUNT(*) AS count FROM (SELECT follower_id AS id FROM follows WHERE following_id=? UNION SELECT f.user_id AS id FROM channel_follows f JOIN channels ch ON ch.id=f.channel_id WHERE ch.owner=?) ids WHERE NOT ${testAccount('ids.id')}`, [targetId, targetId]);
  const followingCount = await dbGet<{ count: number }>(`SELECT COUNT(*) AS count FROM (SELECT following_id AS id FROM follows WHERE follower_id=? UNION SELECT ch.owner AS id FROM channel_follows f JOIN channels ch ON ch.id=f.channel_id WHERE f.user_id=?) ids WHERE NOT ${testAccount('ids.id')}`, [targetId, targetId]);
  return { id: targetId, handle: String(target.handle || ''), name: String(target.name || ''), avatar: String(target.avatar_url || ''), bio: String(target.bio || ''), website: String(target.website_url || ''), location: '', category: '', note: '', official: false, private: privateAccount, posts: Number(posts?.count || 0), followers: Number(followers?.count || 0), following_count: Number(followingCount?.count || 0), following, follow_request_pending: followRequestPending, can_view: !blocked && (!privateAccount || following || viewerId === targetId), is_me: Boolean(viewerId && viewerId === targetId), channel_id: channelId, badge_label: String(target.badge_label || ''), is_automated: Boolean(target.is_automated), badge: target.is_automated ? '' : String(target.badge_label || '').trim() };
}

export async function launchForUser(user: UserRow | null) {
  const row = await dbGet<{ value: string }>("SELECT value FROM network_settings WHERE key='launch_copy'");
  let copy: Record<string, unknown> = {};
  try { copy = row?.value ? JSON.parse(row.value) : {}; } catch { copy = {}; }
  const rsvp = Boolean(user && await dbGet('SELECT 1 AS ok FROM launch_rsvps WHERE user_id=?', [user.id]));
  return { ...LAUNCH, ...copy, rsvp };
}

export async function publicDiscovery(user: UserRow | null, scope: 'public' | 'following' = 'public') {
  const [broadcasts, stories, events, latest, channels] = await Promise.all([
    listRecords(user, { kind: 'live', scope, limit: 9 }),
    listRecords(user, { kind: 'article', scope, limit: 9 }),
    listRecords(user, { kind: 'event', scope, limit: 9 }),
    listRecords(user, { scope, limit: 8 }),
    listChannels(user, '', scope, 8)
  ]);
  return { broadcasts: broadcasts.items, stories: stories.items, events: events.items, latest: latest.items, channels: channels.items };
}

export async function dashboardForUser(user: UserRow) {
  const channel = await getChannelForUser(user);
  const counts = await dbAll<{ kind: string; count: number }>('SELECT kind,COUNT(*) AS count FROM records WHERE owner=? GROUP BY kind', [user.id]);
  const balance = await dbGet<{ balance: number }>('SELECT COALESCE(SUM(amount),0) AS balance FROM ledger WHERE user_id=?', [user.id]);
  const followers = await dbGet<{ count: number }>(`SELECT COUNT(*) AS count FROM channel_follows WHERE channel_id=? AND NOT ${testAccount('channel_follows.user_id')}`, [channel?.id || 0]);
  const following = await dbGet<{ count: number }>('SELECT COUNT(*) AS count FROM channel_follows WHERE user_id=?', [user.id]);
  const followingUsers = await dbGet<{ count: number }>('SELECT COUNT(*) AS count FROM follows WHERE follower_id=?', [user.id]);
  const likes = await dbGet<{ count: number }>(`SELECT COUNT(*) AS count FROM actions a JOIN records r ON r.id=a.record_id WHERE r.owner=? AND a.kind='like' AND NOT ${testAccount('a.user_id')}`, [user.id]);
  const ledger = await dbAll('SELECT amount,reference,created FROM ledger WHERE user_id=? ORDER BY id DESC LIMIT 100', [user.id]);
  const rsvps = await dbAll('SELECT r.id,r.title FROM records r JOIN actions a ON a.record_id=r.id WHERE a.user_id=? AND a.kind=\'rsvp\' AND r.state=\'published\'', [user.id]);
  const launchRsvp = Boolean(await dbGet('SELECT 1 AS ok FROM launch_rsvps WHERE user_id=?', [user.id]));
  return { counts: Object.fromEntries(counts.map(row => [row.kind, Number(row.count)])), followers: Number(followers?.count || 0), following: Number(following?.count || 0) + Number(followingUsers?.count || 0), likes: Number(likes?.count || 0), balance: Number(balance?.balance || 0), launch_rsvp: launchRsvp, ledger, rsvps };
}

export function capabilities(user: UserRow | null) {
  const sandbox = ['1', 'true', 'yes', 'on'].includes(String(process.env.SANDBOX_MODE || '').toLowerCase());
  return { billing: false, payouts: false, email_verification: false, managed_live_ingest: false, production_cockpit: Boolean(user?.admin), external_social: false, push: false, sandbox_mode: sandbox, sandbox_billing: sandbox };
}

export async function audit(user: UserRow, action: string, objectId: number | null = null) {
  await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [user.id, action, objectId, now()]);
}
