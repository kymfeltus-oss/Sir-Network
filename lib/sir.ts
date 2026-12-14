import { dbAll, dbGet, dbRun, databaseMode, type DbRow } from './db';
import { type UserRow, now } from './auth';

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
  return {
    ...row,
    extra: parseExtra(row.extra),
    owner_name: row.owner_name || '',
    likes: Number(row.likes || 0),
    liked: Boolean(row.liked),
    saved: Boolean(row.saved),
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
    'NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=ch.owner) OR (b.blocked_id=? AND b.user_id=ch.owner))'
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
  params.push(Math.min(48, Math.max(1, limit)) + 1);
  const rows = await dbAll<ChannelRow>(`SELECT ch.*, (SELECT COUNT(*) FROM channel_follows f WHERE f.channel_id=ch.id) + (SELECT COUNT(*) FROM follows f WHERE f.following_id=ch.owner) AS followers, (EXISTS (SELECT 1 FROM channel_follows f WHERE f.user_id=? AND f.channel_id=ch.id) OR EXISTS (SELECT 1 FROM follows f WHERE f.follower_id=? AND f.following_id=ch.owner)) AS following FROM channels ch WHERE ${where.join(' AND ')} ORDER BY ch.id DESC LIMIT ?`, [uid, uid, ...params]);
  const items = rows.slice(0, limit).map(row => channelOutput(row, uid));
  return { items, next: rows.length > limit ? Number(items.at(-1)?.id || 0) : null };
}

async function isEntitled(userId: number, channelId: number | null) {
  if (!channelId) return false;
  const row = await dbGet('SELECT 1 AS ok FROM entitlements e JOIN records t ON t.id=e.tier_id WHERE e.user_id=? AND e.expires>? AND t.channel_id=? AND t.kind=\'tier\' AND t.state=\'published\' LIMIT 1', [userId, now(), channelId]);
  return Boolean(row);
}

export async function listRecords(user: UserRow | null, options: { kind?: string; scope?: string; q?: string; channelId?: number; before?: number; limit?: number } = {}) {
  const uid = user?.id || 0;
  const kind = options.kind || '';
  const scope = options.scope || 'public';
  const where = [
    'r.state <> \'archived\'',
    'NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=r.owner) OR (b.blocked_id=? AND b.user_id=r.owner))'
  ];
  const params: unknown[] = [uid, uid];
  if (kind) {
    where.push('r.kind=?');
    params.push(kind);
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
  } else if (scope === 'following') {
    if (!user) throw new Error('Authentication required');
    where.push('(r.channel_id IN (SELECT channel_id FROM channel_follows WHERE user_id=?) OR r.owner IN (SELECT following_id FROM follows WHERE follower_id=?))');
    params.push(uid, uid);
  } else if (scope === 'saved') {
    if (!user) throw new Error('Authentication required');
    where.push('r.id IN (SELECT record_id FROM actions WHERE user_id=? AND kind=\'save\')');
    params.push(uid);
  } else if (scope === 'inbox') {
    if (!user) throw new Error('Authentication required');
    where.push("r.kind='collab' AND r.extra LIKE ?");
    params.push(`%\"target\":${uid}%`);
  } else {
    where.push("r.kind IN ('post','article','live','event','tier','product','giving','campaign') AND r.state='published'");
  }
  if (options.before) {
    where.push('r.id<?');
    params.push(options.before);
  }
  params.push(Math.min(48, Math.max(1, options.limit || 24)) + 1);
  const rows = await dbAll<RecordRow>(`SELECT r.*,u.name AS owner_name,(SELECT COUNT(*) FROM actions a WHERE a.record_id=r.id AND a.kind='like') AS likes,EXISTS(SELECT 1 FROM actions a WHERE a.record_id=r.id AND a.user_id=? AND a.kind='like') AS liked,EXISTS(SELECT 1 FROM actions a WHERE a.record_id=r.id AND a.user_id=? AND a.kind='save') AS saved FROM records r JOIN users u ON u.id=r.owner WHERE ${where.join(' AND ')} ORDER BY r.id DESC LIMIT ?`, [uid, uid, ...params]);
  const visible: RecordRow[] = [];
  for (const row of rows) {
    if (row.visibility === 'members' && !(user && await isEntitled(user.id, row.channel_id))) continue;
    visible.push(row);
  }
  const limit = Math.min(48, Math.max(1, options.limit || 24));
  const items = visible.slice(0, limit).map(row => recordOutput(row, user));
  return { items, next: visible.length > limit ? Number(items.at(-1)?.id || 0) : null };
}

export async function findRecord(id: number, user: UserRow | null) {
  const result = await listRecords(user, { before: 0, limit: 48 });
  const direct = await dbGet<RecordRow>(`SELECT r.*,u.name AS owner_name,(SELECT COUNT(*) FROM actions a WHERE a.record_id=r.id AND a.kind='like') AS likes,EXISTS(SELECT 1 FROM actions a WHERE a.record_id=r.id AND a.user_id=? AND a.kind='like') AS liked,EXISTS(SELECT 1 FROM actions a WHERE a.record_id=r.id AND a.user_id=? AND a.kind='save') AS saved FROM records r JOIN users u ON u.id=r.owner WHERE r.id=?`, [user?.id || 0, user?.id || 0, id]);
  if (!direct) return null;
  if (direct.state === 'archived' || (direct.visibility === 'members' && !(user && await isEntitled(user.id, direct.channel_id)))) return null;
  return recordOutput(direct, user);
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
  const followers = await dbGet<{ count: number }>('SELECT COUNT(*) AS count FROM channel_follows WHERE channel_id=?', [channel?.id || 0]);
  const following = await dbGet<{ count: number }>('SELECT COUNT(*) AS count FROM channel_follows WHERE user_id=?', [user.id]);
  const followingUsers = await dbGet<{ count: number }>('SELECT COUNT(*) AS count FROM follows WHERE follower_id=?', [user.id]);
  const likes = await dbGet<{ count: number }>("SELECT COUNT(*) AS count FROM actions a JOIN records r ON r.id=a.record_id WHERE r.owner=? AND a.kind='like'", [user.id]);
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
