import crypto from 'node:crypto';
import { currentUser, now, type UserRow } from '@/lib/auth';
import { ApiError } from '@/lib/http';
import {
  databaseMode,
  dbAll,
  dbBool,
  dbGet,
  dbInsert,
  dbRun,
  dbTransaction,
  ensureDatabaseSchema,
  type DbRow
} from '@/lib/db';

export type SocietyTier = 'visitor' | 'socialite' | 'premier' | 'founder' | 'admin';
export const SOCIETY_TIER_RANK: Record<SocietyTier, number> = {
  visitor: 0,
  socialite: 1,
  premier: 2,
  founder: 3,
  admin: 99
};
export const SOCIETY_TIER_NAME: Record<SocietyTier, string> = {
  visitor: 'Visitor',
  socialite: 'Socialite',
  premier: 'Premier Socialite',
  founder: 'Founding Socialite',
  admin: 'Admin / Creator'
};

const TIER_DEFS = [
  { key: 'socialite' as const, rank: 1, title: 'Socialite', monthly: 500, description: 'Member feed, Socialite posts, Society rooms and member Live access.' },
  { key: 'premier' as const, rank: 2, title: 'Premier Socialite', monthly: 1500, description: 'Everything in Socialite plus Premier posts, collections, drops and private Live.' },
  { key: 'founder' as const, rank: 3, title: 'Founding Socialite', monthly: 3000, description: 'Everything in Premier plus Founder rooms, Q&A and founding designation.' }
] as const;

const SQLITE_SCHEMA = [
`CREATE TABLE IF NOT EXISTS society_memberships(
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  society_id INTEGER NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,
  tier_id INTEGER REFERENCES society_tiers(id) ON DELETE SET NULL,
  tier TEXT NOT NULL DEFAULT 'visitor',
  tier_rank INTEGER NOT NULL DEFAULT 0,
  billing_interval TEXT,
  status TEXT NOT NULL DEFAULT 'inactive',
  stripe_customer_id TEXT UNIQUE,
  stripe_subscription_id TEXT UNIQUE,
  current_period_end INTEGER,
  rss_token TEXT UNIQUE NOT NULL,
  updated INTEGER NOT NULL
)`,
`CREATE TABLE IF NOT EXISTS society_collections(
  id INTEGER PRIMARY KEY,
  society_id INTEGER NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  min_tier_rank INTEGER NOT NULL DEFAULT 0,
  one_time_price_cents INTEGER,
  created INTEGER NOT NULL,
  UNIQUE(society_id,slug)
)`,
`CREATE TABLE IF NOT EXISTS society_posts(
  id INTEGER PRIMARY KEY,
  society_id INTEGER NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,
  collection_id INTEGER REFERENCES society_collections(id) ON DELETE SET NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  teaser TEXT NOT NULL DEFAULT '',
  min_tier_rank INTEGER NOT NULL DEFAULT 0,
  one_time_price_cents INTEGER,
  is_pinned INTEGER NOT NULL DEFAULT 0,
  scheduled_for INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'published',
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL
)`,
`CREATE TABLE IF NOT EXISTS society_media(
  id TEXT PRIMARY KEY,
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  data BLOB NOT NULL,
  created INTEGER NOT NULL
)`,
`CREATE TABLE IF NOT EXISTS society_post_payloads(
  post_id INTEGER PRIMARY KEY REFERENCES society_posts(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  media_id TEXT REFERENCES society_media(id) ON DELETE SET NULL
)`,
`CREATE TABLE IF NOT EXISTS society_unlocks(
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  society_id INTEGER NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,
  target_key TEXT NOT NULL,
  post_id INTEGER REFERENCES society_posts(id) ON DELETE CASCADE,
  collection_id INTEGER REFERENCES society_collections(id) ON DELETE CASCADE,
  stripe_payment_intent_id TEXT UNIQUE,
  created INTEGER NOT NULL,
  UNIQUE(user_id,target_key)
)`,
`CREATE TABLE IF NOT EXISTS society_post_likes(
  post_id INTEGER NOT NULL REFERENCES society_posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created INTEGER NOT NULL,
  PRIMARY KEY(post_id,user_id)
)`,
`CREATE TABLE IF NOT EXISTS society_post_saves(
  post_id INTEGER NOT NULL REFERENCES society_posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created INTEGER NOT NULL,
  PRIMARY KEY(post_id,user_id)
)`,
`CREATE TABLE IF NOT EXISTS society_post_comments(
  id INTEGER PRIMARY KEY,
  post_id INTEGER NOT NULL REFERENCES society_posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created INTEGER NOT NULL
)`,
`CREATE TABLE IF NOT EXISTS society_poll_options(
  id INTEGER PRIMARY KEY,
  post_id INTEGER NOT NULL REFERENCES society_posts(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
)`,
`CREATE TABLE IF NOT EXISTS society_poll_votes(
  post_id INTEGER NOT NULL REFERENCES society_posts(id) ON DELETE CASCADE,
  option_id INTEGER NOT NULL REFERENCES society_poll_options(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created INTEGER NOT NULL,
  PRIMARY KEY(post_id,user_id)
)`,
`CREATE TABLE IF NOT EXISTS society_threads(
  id INTEGER PRIMARY KEY,
  society_id INTEGER NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,
  channel_slug TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  min_tier_rank INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL
)`,
`CREATE TABLE IF NOT EXISTS society_thread_replies(
  id INTEGER PRIMARY KEY,
  thread_id INTEGER NOT NULL REFERENCES society_threads(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created INTEGER NOT NULL
)`,
`CREATE TABLE IF NOT EXISTS society_benefit_fulfillments(
  id INTEGER PRIMARY KEY,
  society_id INTEGER NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tier TEXT NOT NULL,
  benefit_label TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  due_at INTEGER,
  updated INTEGER NOT NULL
)`,
`CREATE TABLE IF NOT EXISTS society_checkout_sessions(
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  society_id INTEGER NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,
  checkout_type TEXT NOT NULL,
  target_key TEXT NOT NULL,
  expected_amount_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'usd',
  stripe_session_id TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending',
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL
)`,
`CREATE TABLE IF NOT EXISTS society_webhook_events(
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  received INTEGER NOT NULL
)`,
`CREATE TABLE IF NOT EXISTS society_invoices(
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount_paid_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  hosted_invoice_url TEXT,
  created INTEGER NOT NULL
)`,
`CREATE TABLE IF NOT EXISTS society_live_gate(
  id TEXT PRIMARY KEY,
  min_tier_rank INTEGER NOT NULL DEFAULT 0,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated INTEGER NOT NULL
)`
];

const POSTGRES_SCHEMA = [
`CREATE TABLE IF NOT EXISTS society_memberships(
  user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  society_id BIGINT NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,
  tier_id BIGINT REFERENCES society_tiers(id) ON DELETE SET NULL,
  tier TEXT NOT NULL DEFAULT 'visitor',
  tier_rank INTEGER NOT NULL DEFAULT 0,
  billing_interval TEXT,
  status TEXT NOT NULL DEFAULT 'inactive',
  stripe_customer_id TEXT UNIQUE,
  stripe_subscription_id TEXT UNIQUE,
  current_period_end BIGINT,
  rss_token TEXT UNIQUE NOT NULL,
  updated BIGINT NOT NULL
)`,
`CREATE TABLE IF NOT EXISTS society_collections(
  id BIGSERIAL PRIMARY KEY,
  society_id BIGINT NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  min_tier_rank INTEGER NOT NULL DEFAULT 0,
  one_time_price_cents INTEGER,
  created BIGINT NOT NULL,
  UNIQUE(society_id,slug)
)`,
`CREATE TABLE IF NOT EXISTS society_posts(
  id BIGSERIAL PRIMARY KEY,
  society_id BIGINT NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,
  collection_id BIGINT REFERENCES society_collections(id) ON DELETE SET NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  teaser TEXT NOT NULL DEFAULT '',
  min_tier_rank INTEGER NOT NULL DEFAULT 0,
  one_time_price_cents INTEGER,
  is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
  scheduled_for BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published',
  created BIGINT NOT NULL,
  updated BIGINT NOT NULL
)`,
`CREATE TABLE IF NOT EXISTS society_media(
  id TEXT PRIMARY KEY,
  owner BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  data BYTEA NOT NULL,
  created BIGINT NOT NULL
)`,
`CREATE TABLE IF NOT EXISTS society_post_payloads(
  post_id BIGINT PRIMARY KEY REFERENCES society_posts(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  media_id TEXT REFERENCES society_media(id) ON DELETE SET NULL
)`,
`CREATE TABLE IF NOT EXISTS society_unlocks(
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  society_id BIGINT NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,
  target_key TEXT NOT NULL,
  post_id BIGINT REFERENCES society_posts(id) ON DELETE CASCADE,
  collection_id BIGINT REFERENCES society_collections(id) ON DELETE CASCADE,
  stripe_payment_intent_id TEXT UNIQUE,
  created BIGINT NOT NULL,
  UNIQUE(user_id,target_key)
)`,
`CREATE TABLE IF NOT EXISTS society_post_likes(post_id BIGINT NOT NULL REFERENCES society_posts(id) ON DELETE CASCADE,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,created BIGINT NOT NULL,PRIMARY KEY(post_id,user_id))`,
`CREATE TABLE IF NOT EXISTS society_post_saves(post_id BIGINT NOT NULL REFERENCES society_posts(id) ON DELETE CASCADE,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,created BIGINT NOT NULL,PRIMARY KEY(post_id,user_id))`,
`CREATE TABLE IF NOT EXISTS society_post_comments(id BIGSERIAL PRIMARY KEY,post_id BIGINT NOT NULL REFERENCES society_posts(id) ON DELETE CASCADE,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,body TEXT NOT NULL,created BIGINT NOT NULL)`,
`CREATE TABLE IF NOT EXISTS society_poll_options(id BIGSERIAL PRIMARY KEY,post_id BIGINT NOT NULL REFERENCES society_posts(id) ON DELETE CASCADE,label TEXT NOT NULL,sort_order INTEGER NOT NULL DEFAULT 0)`,
`CREATE TABLE IF NOT EXISTS society_poll_votes(post_id BIGINT NOT NULL REFERENCES society_posts(id) ON DELETE CASCADE,option_id BIGINT NOT NULL REFERENCES society_poll_options(id) ON DELETE CASCADE,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,created BIGINT NOT NULL,PRIMARY KEY(post_id,user_id))`,
`CREATE TABLE IF NOT EXISTS society_threads(id BIGSERIAL PRIMARY KEY,society_id BIGINT NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,channel_slug TEXT NOT NULL,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,min_tier_rank INTEGER NOT NULL DEFAULT 1,title TEXT NOT NULL,body TEXT NOT NULL,pinned BOOLEAN NOT NULL DEFAULT FALSE,created BIGINT NOT NULL)`,
`CREATE TABLE IF NOT EXISTS society_thread_replies(id BIGSERIAL PRIMARY KEY,thread_id BIGINT NOT NULL REFERENCES society_threads(id) ON DELETE CASCADE,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,body TEXT NOT NULL,created BIGINT NOT NULL)`,
`CREATE TABLE IF NOT EXISTS society_benefit_fulfillments(id BIGSERIAL PRIMARY KEY,society_id BIGINT NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,tier TEXT NOT NULL,benefit_label TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',due_at BIGINT,updated BIGINT NOT NULL)`,
`CREATE TABLE IF NOT EXISTS society_checkout_sessions(id BIGSERIAL PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,society_id BIGINT NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,checkout_type TEXT NOT NULL,target_key TEXT NOT NULL,expected_amount_cents INTEGER NOT NULL DEFAULT 0,currency TEXT NOT NULL DEFAULT 'usd',stripe_session_id TEXT UNIQUE,status TEXT NOT NULL DEFAULT 'pending',created BIGINT NOT NULL,updated BIGINT NOT NULL)`,
`CREATE TABLE IF NOT EXISTS society_webhook_events(id TEXT PRIMARY KEY,type TEXT NOT NULL,received BIGINT NOT NULL)`,
`CREATE TABLE IF NOT EXISTS society_invoices(id TEXT PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,amount_paid_cents INTEGER NOT NULL,currency TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',hosted_invoice_url TEXT,created BIGINT NOT NULL)`,
`CREATE TABLE IF NOT EXISTS society_live_gate(id TEXT PRIMARY KEY,min_tier_rank INTEGER NOT NULL DEFAULT 0,updated_by BIGINT REFERENCES users(id) ON DELETE SET NULL,updated BIGINT NOT NULL)`
];

let schemaPromise: Promise<void> | null = null;
export function ensureSocietySchema() {
  schemaPromise ??= (async () => {
    await ensureDatabaseSchema();
    const schema = databaseMode() === 'postgres' ? POSTGRES_SCHEMA : SQLITE_SCHEMA;
    for (const statement of schema) await dbRun(statement);
    await dbRun('CREATE INDEX IF NOT EXISTS society_posts_feed ON society_posts(society_id,status,is_pinned,scheduled_for,created)');
    await dbRun('CREATE INDEX IF NOT EXISTS society_threads_channel ON society_threads(society_id,channel_slug,pinned,created)');
    await dbRun('CREATE INDEX IF NOT EXISTS society_comments_post ON society_post_comments(post_id,created)');
    await dbRun('INSERT INTO society_live_gate(id,min_tier_rank,updated) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING', ['current', 0, now()]);
  })();
  return schemaPromise;
}

function flag(value: string | undefined) {
  return ['1', 'true', 'yes', 'on'].includes(String(value || '').trim().toLowerCase());
}

export function canUseSocietyViewAs(user: UserRow | null) {
  if (!user || !(Boolean(user.admin) || ['owner', 'admin'].includes(String(user.role || '').toLowerCase()))) return false;
  return process.env.NODE_ENV !== 'production' || flag(process.env.SOCIETY_VIEW_AS_ENABLED);
}

function requestedViewAs(request: Request) {
  const header = request.headers.get('x-society-view-as');
  const query = new URL(request.url).searchParams.get('viewAs');
  const value = String(header || query || '').toLowerCase() as SocietyTier;
  return Object.hasOwn(SOCIETY_TIER_RANK, value) ? value : null;
}

export type SocietyRow = DbRow & { id: number; owner: number; slug: string; name: string; description: string };

export async function defaultSociety() {
  await ensureSocietySchema();
  const configuredEmail = String(process.env.SOCIETY_OWNER_EMAIL || '').trim().toLowerCase();
  let owner = configuredEmail
    ? await dbGet<{ id: number }>('SELECT id FROM users WHERE LOWER(email)=?', [configuredEmail])
    : null;
  owner ??= await dbGet<{ id: number }>("SELECT id FROM users WHERE role IN ('owner','admin') OR admin=? ORDER BY admin DESC,id ASC LIMIT 1", [dbBool(true)]);
  if (!owner) throw new ApiError('Sir Society owner is not configured yet.', 503);

  let society = await dbGet<SocietyRow>('SELECT * FROM creator_societies WHERE owner=?', [owner.id]);
  if (!society) {
    const id = await dbInsert(
      'INSERT INTO creator_societies(owner,slug,name,description,payouts_enabled,is_live,created) VALUES(?,?,?,?,?,?,?)',
      [owner.id, 'sir-society', 'SIR. Society', 'Culture, closer. Paid creator membership inside SIR Network.', dbBool(false), dbBool(false), now()]
    );
    society = await dbGet<SocietyRow>('SELECT * FROM creator_societies WHERE id=?', [id]);
  }
  if (!society) throw new ApiError('Sir Society could not be initialized.', 503);
  await ensureSocietyTiers(society.id);
  await ensureDefaultCollections(society.id);
  return society;
}

async function ensureSocietyTiers(societyId: number) {
  for (const def of TIER_DEFS) {
    const existing = await dbGet<{ id: number }>('SELECT id FROM society_tiers WHERE society_id=? AND tier_rank=? ORDER BY id LIMIT 1', [societyId, def.rank]);
    if (existing) continue;
    const prefix = `society_${def.key}`;
    await dbInsert(
      'INSERT INTO society_tiers(society_id,record_id,title,description,amount_cents,tier_rank,product_id,price_id,created) VALUES(?,?,?,?,?,?,?,?,?)',
      [societyId, null, def.title, def.description, def.monthly, def.rank, `${prefix}_product`, `${prefix}_monthly`, now()]
    );
  }
}

async function ensureDefaultCollections(societyId: number) {
  const defs = [
    ['culture-notes', 'Culture Notes', 'Ideas, conversations and culture commentary.', 0, null],
    ['behind-scenes', 'Behind the Scenes', 'Build notes and work-in-progress updates.', 1, 1299],
    ['premier-drops', 'Premier Drops', 'Private releases and early access.', 2, 1799],
    ['founder-room', 'Founder Room', 'Inner-circle updates for Founding Socialites.', 3, 2499]
  ] as const;
  for (const [slug, title, description, rank, price] of defs) {
    await dbRun(
      'INSERT INTO society_collections(society_id,slug,title,description,min_tier_rank,one_time_price_cents,created) VALUES(?,?,?,?,?,?,?) ON CONFLICT(society_id,slug) DO NOTHING',
      [societyId, slug, title, description, rank, price, now()]
    );
  }
}

export async function membershipFor(userId: number | null, societyId: number) {
  if (!userId) return null;
  await ensureSocietySchema();
  return dbGet<DbRow>('SELECT * FROM society_memberships WHERE user_id=? AND society_id=?', [userId, societyId]);
}

export async function societyViewerContext(request: Request, user: UserRow | null, societyId: number) {
  const membership = await membershipFor(user?.id || null, societyId);
  const active = membership && ['active', 'trialing'].includes(String(membership.status || ''));
  const realTier = active ? String(membership?.tier || 'visitor') as SocietyTier : 'visitor';
  const realRank = active ? Number(membership?.tier_rank || 0) : 0;
  const viewAs = canUseSocietyViewAs(user) ? requestedViewAs(request) : null;
  const tier = viewAs || realTier;
  const tierRank = viewAs ? SOCIETY_TIER_RANK[viewAs] : realRank;
  return {
    user,
    membership,
    tier,
    tierRank,
    realTier,
    realRank,
    viewAs,
    canViewAs: canUseSocietyViewAs(user),
    isCreator: Boolean(user && (Number(user.id) === Number((await defaultSociety()).owner) || user.admin || ['owner','admin'].includes(String(user.role || '').toLowerCase())))
  };
}

export function requireSocietyCreator(context: Awaited<ReturnType<typeof societyViewerContext>>) {
  if (!context.user) throw new ApiError('Sign in to continue.', 401);
  if (!context.isCreator) throw new ApiError('Creator access required.', 403);
  return context.user;
}

export function requireSignedIn(user: UserRow | null) {
  if (!user) throw new ApiError('Sign in to continue.', 401);
  return user;
}

async function unlockedTargetKeys(userId: number | null, societyId: number) {
  if (!userId) return new Set<string>();
  const rows = await dbAll<{ target_key: string }>('SELECT target_key FROM society_unlocks WHERE user_id=? AND society_id=?', [userId, societyId]);
  return new Set(rows.map(row => String(row.target_key)));
}

export async function listSocietyCollections(request: Request, user: UserRow | null, societyId: number) {
  const context = await societyViewerContext(request, user, societyId);
  const unlocks = await unlockedTargetKeys(user?.id || null, societyId);
  const rows = await dbAll<DbRow>(
    `SELECT c.*,COUNT(p.id) AS post_count
     FROM society_collections c LEFT JOIN society_posts p ON p.collection_id=c.id AND p.status='published'
     WHERE c.society_id=? GROUP BY c.id ORDER BY c.created ASC,c.id ASC`,
    [societyId]
  );
  return rows.map(row => ({
    id: Number(row.id), slug: String(row.slug), title: String(row.title), description: String(row.description || ''),
    minTierRank: Number(row.min_tier_rank || 0), oneTimePriceCents: row.one_time_price_cents == null ? null : Number(row.one_time_price_cents),
    postCount: Number(row.post_count || 0), unlocked: context.tierRank >= Number(row.min_tier_rank || 0) || unlocks.has(`collection:${row.id}`)
  }));
}

async function commentOutputs(postId: number) {
  const rows = await dbAll<DbRow>(
    `SELECT c.id,c.body,c.created,u.id AS user_id,u.name,u.handle,u.avatar_url,
      COALESCE(m.tier,'visitor') AS tier,COALESCE(m.tier_rank,0) AS tier_rank
     FROM society_post_comments c JOIN users u ON u.id=c.user_id
     LEFT JOIN society_memberships m ON m.user_id=u.id
     WHERE c.post_id=? ORDER BY c.id ASC`, [postId]
  );
  return rows.map(row => ({ id:Number(row.id), body:String(row.body), created:Number(row.created), author:{ id:Number(row.user_id), name:String(row.name), handle:String(row.handle), avatar:String(row.avatar_url||''), tier:String(row.tier||'visitor'), tierRank:Number(row.tier_rank||0) } }));
}

async function pollOutput(postId: number, userId: number | null) {
  const [options, vote] = await Promise.all([
    dbAll<DbRow>(`SELECT o.id,o.label,o.sort_order,COUNT(v.user_id) AS votes FROM society_poll_options o LEFT JOIN society_poll_votes v ON v.option_id=o.id WHERE o.post_id=? GROUP BY o.id ORDER BY o.sort_order ASC,o.id ASC`, [postId]),
    userId ? dbGet<{ option_id: number }>('SELECT option_id FROM society_poll_votes WHERE post_id=? AND user_id=?', [postId, userId]) : Promise.resolve(null)
  ]);
  return { options: options.map(o => ({ id:Number(o.id), label:String(o.label), votes:Number(o.votes||0) })), myVote: vote ? Number(vote.option_id) : null };
}

export async function listSocietyPosts(request: Request, user: UserRow | null, societyId: number) {
  const context = await societyViewerContext(request, user, societyId);
  const unlocks = await unlockedTargetKeys(user?.id || null, societyId);
  const rows = await dbAll<DbRow>(
    `SELECT p.*,pl.body,pl.media_id,c.slug AS collection_slug,
      (SELECT COUNT(*) FROM society_post_likes l WHERE l.post_id=p.id) AS likes_count,
      (SELECT COUNT(*) FROM society_post_comments pc WHERE pc.post_id=p.id) AS comments_count,
      CASE WHEN ?=0 THEN 0 ELSE EXISTS(SELECT 1 FROM society_post_likes l WHERE l.post_id=p.id AND l.user_id=?) END AS liked_by_me,
      CASE WHEN ?=0 THEN 0 ELSE EXISTS(SELECT 1 FROM society_post_saves s WHERE s.post_id=p.id AND s.user_id=?) END AS saved_by_me
     FROM society_posts p
     LEFT JOIN society_post_payloads pl ON pl.post_id=p.id
     LEFT JOIN society_collections c ON c.id=p.collection_id
     WHERE p.society_id=? AND p.status='published' AND p.scheduled_for<=?
     ORDER BY p.is_pinned DESC,p.created DESC,p.id DESC`,
    [user?.id || 0, user?.id || 0, user?.id || 0, user?.id || 0, societyId, now()]
  );
  return Promise.all(rows.map(async row => {
    const postId = Number(row.id);
    const minRank = Number(row.min_tier_rank || 0);
    const collectionId = row.collection_id == null ? null : Number(row.collection_id);
    const unlocked = context.tierRank >= minRank || unlocks.has(`post:${postId}`) || (collectionId ? unlocks.has(`collection:${collectionId}`) : false);
    const type = String(row.type);
    return {
      id: postId, type, title:String(row.title), teaser:String(row.teaser||''), body: unlocked ? String(row.body||'') : undefined,
      minTierRank:minRank, oneTimePriceCents: row.one_time_price_cents == null ? null : Number(row.one_time_price_cents),
      isPinned:Boolean(row.is_pinned), collectionId, collectionSlug:String(row.collection_slug||''), created:Number(row.created),
      likesCount:Number(row.likes_count||0), commentsCount:Number(row.comments_count||0), likedByMe:Boolean(row.liked_by_me), savedByMe:Boolean(row.saved_by_me),
      unlocked, hasMedia: unlocked && Boolean(row.media_id),
      poll: type === 'poll' && unlocked ? await pollOutput(postId, user?.id || null) : null,
      comments: unlocked ? await commentOutputs(postId) : []
    };
  }));
}

export async function togglePostLike(user: UserRow, postId: number) {
  await ensureSocietySchema();
  const exists = await dbGet('SELECT 1 AS ok FROM society_post_likes WHERE post_id=? AND user_id=?', [postId, user.id]);
  if (exists) await dbRun('DELETE FROM society_post_likes WHERE post_id=? AND user_id=?', [postId, user.id]);
  else await dbRun('INSERT INTO society_post_likes(post_id,user_id,created) VALUES(?,?,?)', [postId, user.id, now()]);
  return { active: !exists };
}

export async function togglePostSave(user: UserRow, postId: number) {
  await ensureSocietySchema();
  const exists = await dbGet('SELECT 1 AS ok FROM society_post_saves WHERE post_id=? AND user_id=?', [postId, user.id]);
  if (exists) await dbRun('DELETE FROM society_post_saves WHERE post_id=? AND user_id=?', [postId, user.id]);
  else await dbRun('INSERT INTO society_post_saves(post_id,user_id,created) VALUES(?,?,?)', [postId, user.id, now()]);
  return { active: !exists };
}

export async function voteOnSocietyPoll(user: UserRow, postId: number, optionId: number) {
  const option = await dbGet('SELECT 1 AS ok FROM society_poll_options WHERE id=? AND post_id=?', [optionId, postId]);
  if (!option) throw new ApiError('Poll option unavailable.', 404);
  await dbRun('INSERT INTO society_poll_votes(post_id,option_id,user_id,created) VALUES(?,?,?,?) ON CONFLICT(post_id,user_id) DO NOTHING', [postId, optionId, user.id, now()]);
  return pollOutput(postId, user.id);
}

export async function addSocietyComment(user: UserRow, postId: number, body: string) {
  const clean = body.trim();
  if (!clean || clean.length > 4000) throw new ApiError('Comment must be between 1 and 4000 characters.', 400);
  const id = await dbInsert('INSERT INTO society_post_comments(post_id,user_id,body,created) VALUES(?,?,?,?)', [postId, user.id, clean, now()]);
  return { id, comments: await commentOutputs(postId) };
}

export async function createSocietyPost(user: UserRow, societyId: number, input: Record<string, unknown>) {
  const type = String(input.type || 'text').toLowerCase();
  if (!['text','video','audio','image','poll'].includes(type)) throw new ApiError('Unsupported post type.', 400);
  const title = String(input.title || '').trim();
  const teaser = String(input.teaser || '').trim();
  const body = String(input.body || '').trim();
  if (!title || title.length > 180 || body.length > 30_000 || teaser.length > 500) throw new ApiError('Invalid post content.', 400);
  const minTierRank = Math.max(0, Math.min(3, Number(input.minTierRank || 0)));
  const price = input.oneTimePriceCents == null || input.oneTimePriceCents === '' ? null : Number(input.oneTimePriceCents);
  if (price != null && (!Number.isInteger(price) || price < 100 || price > 100_000)) throw new ApiError('One-time price must be between $1 and $1,000.', 400);
  const collectionId = input.collectionId ? Number(input.collectionId) : null;
  const scheduledFor = input.scheduledFor ? Number(input.scheduledFor) : now();
  const mediaId = input.mediaId ? String(input.mediaId) : null;
  if (mediaId && !await dbGet('SELECT 1 AS ok FROM society_media WHERE id=? AND owner=?', [mediaId, user.id])) throw new ApiError('Media upload unavailable.', 404);
  return dbTransaction(async () => {
    const id = await dbInsert('INSERT INTO society_posts(society_id,collection_id,type,title,teaser,min_tier_rank,one_time_price_cents,is_pinned,scheduled_for,status,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', [societyId, collectionId, type, title, teaser, minTierRank, price, dbBool(Boolean(input.isPinned)), scheduledFor, 'published', now(), now()]);
    await dbRun('INSERT INTO society_post_payloads(post_id,body,media_id) VALUES(?,?,?)', [id, body, mediaId]);
    if (type === 'poll') {
      const options = Array.isArray(input.pollOptions) ? input.pollOptions.map(v => String(v).trim()).filter(Boolean).slice(0, 10) : [];
      if (options.length < 2) throw new ApiError('Polls require at least two options.', 400);
      for (let i = 0; i < options.length; i++) await dbInsert('INSERT INTO society_poll_options(post_id,label,sort_order) VALUES(?,?,?)', [id, options[i].slice(0, 160), i]);
    }
    await notifyEligibleMembers(societyId, user.id, minTierRank, 'society_post', id);
    return { id };
  });
}

export async function updateSocietyPost(user: UserRow, postId: number, input: Record<string, unknown>) {
  const owned = await dbGet<{ society_id:number }>('SELECT p.society_id FROM society_posts p JOIN creator_societies s ON s.id=p.society_id WHERE p.id=? AND s.owner=?', [postId, user.id]);
  if (!owned && !user.admin && !['owner','admin'].includes(String(user.role||''))) throw new ApiError('Only the creator may edit this post.', 403);
  if (typeof input.isPinned === 'boolean') await dbRun('UPDATE society_posts SET is_pinned=?,updated=? WHERE id=?', [dbBool(input.isPinned), now(), postId]);
  if (typeof input.title === 'string') await dbRun('UPDATE society_posts SET title=?,updated=? WHERE id=?', [input.title.trim().slice(0,180), now(), postId]);
  if (typeof input.teaser === 'string') await dbRun('UPDATE society_posts SET teaser=?,updated=? WHERE id=?', [input.teaser.trim().slice(0,500), now(), postId]);
  if (typeof input.body === 'string') await dbRun('UPDATE society_post_payloads SET body=? WHERE post_id=?', [input.body.trim().slice(0,30_000), postId]);
  return { updated:true };
}

export async function deleteSocietyPost(user: UserRow, postId: number) {
  const owned = await dbGet('SELECT 1 AS ok FROM society_posts p JOIN creator_societies s ON s.id=p.society_id WHERE p.id=? AND s.owner=?', [postId, user.id]);
  if (!owned && !user.admin && !['owner','admin'].includes(String(user.role||''))) throw new ApiError('Only the creator may delete this post.', 403);
  await dbRun('DELETE FROM society_posts WHERE id=?', [postId]);
  return { deleted:true };
}

export async function createSocietyMedia(user: UserRow, file: File) {
  await ensureSocietySchema();
  const max = 50 * 1024 * 1024;
  if (!file.size || file.size > max) throw new ApiError('Media must be between 1 byte and 50 MB.', 400);
  if (!/^(image\/|video\/|audio\/)/i.test(file.type)) throw new ApiError('Upload an image, video, or audio file.', 400);
  const id = crypto.randomBytes(18).toString('hex');
  const bytes = Buffer.from(await file.arrayBuffer());
  await dbRun('INSERT INTO society_media(id,owner,name,mime,bytes,data,created) VALUES(?,?,?,?,?,?,?)', [id, user.id, file.name.slice(0,180), file.type, file.size, bytes, now()]);
  return { id, name:file.name, mime:file.type, bytes:file.size };
}

export async function societyMediaForPost(request: Request, user: UserRow | null, postId: number) {
  const society = await defaultSociety();
  const context = await societyViewerContext(request, user, society.id);
  const row = await dbGet<DbRow>('SELECT p.id,p.collection_id,p.min_tier_rank,pl.media_id,m.mime,m.bytes,m.data FROM society_posts p JOIN society_post_payloads pl ON pl.post_id=p.id JOIN society_media m ON m.id=pl.media_id WHERE p.id=? AND p.society_id=?', [postId, society.id]);
  if (!row) throw new ApiError('Media unavailable.', 404);
  const unlocks = await unlockedTargetKeys(user?.id || null, society.id);
  const unlocked = context.tierRank >= Number(row.min_tier_rank||0) || unlocks.has(`post:${postId}`) || (row.collection_id && unlocks.has(`collection:${row.collection_id}`));
  if (!unlocked) throw new ApiError('Membership or purchase required.', 403);
  return { mime:String(row.mime), bytes:Number(row.bytes), data:row.data as Uint8Array };
}

export async function listSocietyThreads(request: Request, user: UserRow | null, societyId: number) {
  const context = await societyViewerContext(request, user, societyId);
  const rows = await dbAll<DbRow>('SELECT t.*,u.name,u.handle,u.avatar_url FROM society_threads t JOIN users u ON u.id=t.user_id WHERE t.society_id=? AND t.min_tier_rank<=? ORDER BY t.pinned DESC,t.created DESC', [societyId, context.tierRank]);
  return Promise.all(rows.map(async row => ({
    id:Number(row.id), channelSlug:String(row.channel_slug), title:String(row.title), body:String(row.body), minTierRank:Number(row.min_tier_rank), pinned:Boolean(row.pinned), created:Number(row.created),
    author:{ name:String(row.name), handle:String(row.handle), avatar:String(row.avatar_url||'') },
    replies:(await dbAll<DbRow>('SELECT r.id,r.body,r.created,u.name,u.handle,u.avatar_url FROM society_thread_replies r JOIN users u ON u.id=r.user_id WHERE r.thread_id=? ORDER BY r.id ASC',[row.id])).map(r=>({id:Number(r.id),body:String(r.body),created:Number(r.created),author:{name:String(r.name),handle:String(r.handle),avatar:String(r.avatar_url||'')}}))
  })));
}

export async function createSocietyThread(user: UserRow, societyId:number, input:Record<string,unknown>, tierRank:number) {
  const minTierRank=Math.max(1,Math.min(3,Number(input.minTierRank||1)));
  if (tierRank < minTierRank) throw new ApiError('Your membership does not include this room.',403);
  const channel=String(input.channelSlug||'general').trim().slice(0,80), title=String(input.title||'').trim().slice(0,180), body=String(input.body||'').trim().slice(0,8000);
  if(!title||!body) throw new ApiError('Thread title and body are required.',400);
  return { id: await dbInsert('INSERT INTO society_threads(society_id,channel_slug,user_id,min_tier_rank,title,body,pinned,created) VALUES(?,?,?,?,?,?,?,?)',[societyId,channel,user.id,minTierRank,title,body,dbBool(false),now()]) };
}

export async function addSocietyThreadReply(user:UserRow,threadId:number,body:string,tierRank:number){
  const thread=await dbGet<{min_tier_rank:number}>('SELECT min_tier_rank FROM society_threads WHERE id=?',[threadId]);
  if(!thread) throw new ApiError('Thread unavailable.',404);
  if(tierRank<Number(thread.min_tier_rank)) throw new ApiError('Your membership does not include this room.',403);
  const clean=body.trim().slice(0,8000); if(!clean) throw new ApiError('Reply is required.',400);
  return { id:await dbInsert('INSERT INTO society_thread_replies(thread_id,user_id,body,created) VALUES(?,?,?,?)',[threadId,user.id,clean,now()]) };
}

export async function notifyEligibleMembers(societyId:number, actorId:number, minTierRank:number, kind:string, objectId:number){
  const rows=await dbAll<{user_id:number}>('SELECT user_id FROM society_memberships WHERE society_id=? AND status IN (\'active\',\'trialing\') AND tier_rank>=?',[societyId,minTierRank]);
  for(const row of rows){ if(Number(row.user_id)===actorId) continue; await dbRun('INSERT INTO social_notices(recipient,actor,kind,object_id,created) VALUES(?,?,?,?,?)',[row.user_id,actorId,kind,objectId,now()]); }
}

export async function massMessageSociety(user:UserRow,societyId:number,audience:string,body:string){
  const clean=body.trim().slice(0,4000); if(!clean) throw new ApiError('Message is required.',400);
  const minimum=audience==='founder'?3:audience==='premier'?2:audience==='socialite'?1:1;
  const exact=audience==='socialite';
  const rows=await dbAll<{user_id:number}>(`SELECT user_id FROM society_memberships WHERE society_id=? AND status IN ('active','trialing') AND ${exact?'tier_rank=?':'tier_rank>=?'}`,[societyId,minimum]);
  for(const row of rows){ if(Number(row.user_id)===user.id) continue; await dbInsert('INSERT INTO direct_messages(sender,recipient,body,created,kind,media,shared_record_id) VALUES(?,?,?,?,?,?,?)',[user.id,row.user_id,clean,now(),'text','',null]); }
  return { sent:rows.filter(r=>Number(r.user_id)!==user.id).length };
}

export async function listBenefits(societyId:number){
  const rows=await dbAll<DbRow>('SELECT b.*,u.name,u.handle FROM society_benefit_fulfillments b JOIN users u ON u.id=b.user_id WHERE b.society_id=? ORDER BY CASE b.status WHEN \'pending\' THEN 0 WHEN \'in_progress\' THEN 1 WHEN \'shipped\' THEN 2 ELSE 3 END,b.id ASC',[societyId]);
  return rows.map(r=>({id:Number(r.id),member:{name:String(r.name),handle:String(r.handle)},tier:String(r.tier),benefitLabel:String(r.benefit_label),status:String(r.status),dueAt:r.due_at?Number(r.due_at):null,updated:Number(r.updated)}));
}

export async function advanceBenefit(id:number){
  const row=await dbGet<{status:string}>('SELECT status FROM society_benefit_fulfillments WHERE id=?',[id]); if(!row) throw new ApiError('Benefit unavailable.',404);
  const flow=['pending','in_progress','shipped','completed']; const next=flow[Math.min(flow.indexOf(String(row.status))+1,flow.length-1)];
  await dbRun('UPDATE society_benefit_fulfillments SET status=?,updated=? WHERE id=?',[next,now(),id]); return {status:next};
}

export async function societyLiveState(request:Request,user:UserRow|null,societyId:number){
  const context=await societyViewerContext(request,user,societyId);
  const [gate,live]=await Promise.all([
    dbGet<{min_tier_rank:number}>('SELECT min_tier_rank FROM society_live_gate WHERE id=?',['current']),
    dbGet<DbRow>('SELECT is_live,current_state,playback_url,publish_status,playback_status FROM live_stream_state ORDER BY updated_at DESC LIMIT 1')
  ]);
  const minTierRank=Number(gate?.min_tier_rank||0),isLive=Boolean(live?.is_live);
  return {isLive,minTierRank,allowed:isLive&&context.tierRank>=minTierRank,requiredTier:tierForRank(minTierRank),viewerUrl:'/live/stream',hubUrl:'/live/hub',state:String(live?.current_state||'offline')};
}

export async function setSocietyLiveGate(user:UserRow,minTierRank:number){
  if(!Number.isInteger(minTierRank)||minTierRank<0||minTierRank>3) throw new ApiError('Invalid Live tier.',400);
  await dbRun('INSERT INTO society_live_gate(id,min_tier_rank,updated_by,updated) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET min_tier_rank=excluded.min_tier_rank,updated_by=excluded.updated_by,updated=excluded.updated',['current',minTierRank,user.id,now()]);
  const society=await defaultSociety(); await notifyEligibleMembers(society.id,user.id,minTierRank,'society_live',0); return {minTierRank};
}

export function tierForRank(rank:number):SocietyTier { return rank>=99?'admin':rank>=3?'founder':rank>=2?'premier':rank>=1?'socialite':'visitor'; }

export async function societyInvoices(userId:number){
  return (await dbAll<DbRow>('SELECT * FROM society_invoices WHERE user_id=? ORDER BY created DESC',[userId])).map(r=>({id:String(r.id),amountPaidCents:Number(r.amount_paid_cents),currency:String(r.currency),description:String(r.description||''),hostedInvoiceUrl:String(r.hosted_invoice_url||''),created:Number(r.created)}));
}

export async function societyState(request:Request){
  const society=await defaultSociety();
  const user=await currentUser(request);
  const context=await societyViewerContext(request,user,society.id);
  const [posts,collections,threads,live,invoices,tiers]=await Promise.all([
    listSocietyPosts(request,user,society.id),listSocietyCollections(request,user,society.id),listSocietyThreads(request,user,society.id),societyLiveState(request,user,society.id),user?societyInvoices(user.id):[],dbAll<DbRow>('SELECT id,title,description,amount_cents,tier_rank FROM society_tiers WHERE society_id=? ORDER BY tier_rank ASC',[society.id])
  ]);
  return {
    society:{id:society.id,slug:society.slug,name:society.name,description:society.description,ownerId:society.owner},
    viewer:{signedIn:Boolean(user),id:user?.id||null,name:user?.name||'',handle:user?.handle||'',avatar:user?.avatar_url||'',tier:context.tier,tierRank:context.tierRank,realTier:context.realTier,realRank:context.realRank,viewAs:context.viewAs,canViewAs:context.canViewAs,isCreator:context.isCreator},
    membership:context.membership?{tier:String(context.membership.tier),tierRank:Number(context.membership.tier_rank||0),status:String(context.membership.status),billingInterval:String(context.membership.billing_interval||''),currentPeriodEnd:context.membership.current_period_end?Number(context.membership.current_period_end):null,rssToken:String(context.membership.rss_token||'')}:null,
    tiers:tiers.map(t=>({id:Number(t.id),title:String(t.title),description:String(t.description),amountCents:Number(t.amount_cents),tierRank:Number(t.tier_rank)})),
    posts,collections,threads,live,invoices,
    benefits:context.isCreator?await listBenefits(society.id):[]
  };
}

export async function grantMembership(input:{userId:number;societyId:number;tier:SocietyTier;status:string;billingInterval?:string|null;customerId?:string|null;subscriptionId?:string|null;currentPeriodEnd?:number|null}){
  const rank=SOCIETY_TIER_RANK[input.tier]||0;
  const tierRow=rank?await dbGet<{id:number}>('SELECT id FROM society_tiers WHERE society_id=? AND tier_rank=? ORDER BY id LIMIT 1',[input.societyId,rank]):null;
  const token=crypto.randomUUID();
  await dbRun(`INSERT INTO society_memberships(user_id,society_id,tier_id,tier,tier_rank,billing_interval,status,stripe_customer_id,stripe_subscription_id,current_period_end,rss_token,updated)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET society_id=excluded.society_id,tier_id=excluded.tier_id,tier=excluded.tier,tier_rank=excluded.tier_rank,billing_interval=excluded.billing_interval,status=excluded.status,stripe_customer_id=COALESCE(excluded.stripe_customer_id,society_memberships.stripe_customer_id),stripe_subscription_id=COALESCE(excluded.stripe_subscription_id,society_memberships.stripe_subscription_id),current_period_end=excluded.current_period_end,updated=excluded.updated`,
    [input.userId,input.societyId,tierRow?.id||null,input.tier,rank,input.billingInterval||null,input.status,input.customerId||null,input.subscriptionId||null,input.currentPeriodEnd||null,token,now()]);
  if(['active','trialing'].includes(input.status)&&['premier','founder'].includes(input.tier)){
    const label=input.tier==='founder'?'Founding Socialite Welcome Pack & Q&A Access':'Premier Socialite Digital Drop Access';
    const existing=await dbGet('SELECT 1 AS ok FROM society_benefit_fulfillments WHERE user_id=? AND society_id=? AND benefit_label=? AND status<>?',[input.userId,input.societyId,label,'completed']);
    if(!existing) await dbInsert('INSERT INTO society_benefit_fulfillments(society_id,user_id,tier,benefit_label,status,due_at,updated) VALUES(?,?,?,?,?,?,?)',[input.societyId,input.userId,input.tier,label,'pending',now()+14*86400,now()]);
  }
}

export async function grantUnlock(input:{userId:number;societyId:number;targetKey:string;paymentIntentId?:string|null}){
  const [kind,idRaw]=input.targetKey.split(':'); const id=Number(idRaw); if(!['post','collection'].includes(kind)||!Number.isSafeInteger(id)||id<1) throw new ApiError('Invalid unlock target.',400);
  await dbRun('INSERT INTO society_unlocks(user_id,society_id,target_key,post_id,collection_id,stripe_payment_intent_id,created) VALUES(?,?,?,?,?,?,?) ON CONFLICT(user_id,target_key) DO NOTHING',[input.userId,input.societyId,input.targetKey,kind==='post'?id:null,kind==='collection'?id:null,input.paymentIntentId||null,now()]);
}

export async function rssMembership(token:string){
  await ensureSocietySchema();
  const membership=await dbGet<DbRow>(`SELECT m.*,u.id AS user_id FROM society_memberships m JOIN users u ON u.id=m.user_id WHERE m.rss_token=? AND m.status IN ('active','trialing')`,[token]);
  return membership;
}

export async function rssAudioPosts(token:string){
  const membership=await rssMembership(token); if(!membership) throw new ApiError('Private RSS feed unavailable.',404);
  const unlocks=await unlockedTargetKeys(Number(membership.user_id),Number(membership.society_id));
  const rows=await dbAll<DbRow>(`SELECT p.id,p.title,p.teaser,p.created,p.min_tier_rank,p.collection_id,pl.body,pl.media_id,m.mime,m.bytes FROM society_posts p JOIN society_post_payloads pl ON pl.post_id=p.id JOIN society_media m ON m.id=pl.media_id WHERE p.society_id=? AND p.type='audio' AND p.status='published' AND p.scheduled_for<=? ORDER BY p.created DESC`,[membership.society_id,now()]);
  return {membership,posts:rows.filter(r=>Number(membership.tier_rank)>=Number(r.min_tier_rank)||unlocks.has(`post:${r.id}`)||(r.collection_id&&unlocks.has(`collection:${r.collection_id}`))).map(r=>({id:Number(r.id),title:String(r.title),description:String(r.body||r.teaser||''),created:Number(r.created),mime:String(r.mime),bytes:Number(r.bytes)}))};
}

export async function rssMedia(token:string,postId:number){
  const feed=await rssAudioPosts(token); if(!feed.posts.some(p=>p.id===postId)) throw new ApiError('Audio unavailable.',404);
  const row=await dbGet<DbRow>('SELECT m.mime,m.bytes,m.data FROM society_post_payloads pl JOIN society_media m ON m.id=pl.media_id WHERE pl.post_id=?',[postId]); if(!row) throw new ApiError('Audio unavailable.',404);
  return {mime:String(row.mime),bytes:Number(row.bytes),data:row.data as Uint8Array};
}
