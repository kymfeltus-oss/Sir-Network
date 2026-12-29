import crypto from 'node:crypto';
import { currentUser, now, type UserRow } from '@/lib/auth';
import { ensureContentReports, removedByReport } from '@/lib/content-reports';
import { ApiError, refuseObjectionable } from '@/lib/http';
import { cleanUpload } from '@/lib/media-privacy-server';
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
import { expireSocietyLiveGate } from '@/lib/live/gate-reset';
import { stopRelay } from '@/lib/live/relay';
import { createNotice, isBlocked, listThread, markThreadRead } from '@/lib/social';
import { blockedPair, hiddenAccount, suspendedAccount, testAccount, underageAccount } from '@/lib/suspension';

export type SocietyTier = 'visitor' | 'free' | 'socialite' | 'premier' | 'founder' | 'admin';
export const SOCIETY_TIER_RANK: Record<SocietyTier, number> = {
  visitor: 0,
  free: 0,
  socialite: 1,
  premier: 2,
  founder: 3,
  admin: 99
};
export const SOCIETY_TIER_NAME: Record<SocietyTier, string> = {
  visitor: 'Visitor',
  free: 'Free member',
  socialite: 'Socialite',
  premier: 'Premier Socialite',
  founder: 'Founding Socialite',
  admin: 'Admin / Creator'
};

/** Statuses that keep paid access. past_due keeps it while Stripe retries a declined renewal, as Patreon does. */
export const PAID_STATUSES = ['active', 'trialing', 'past_due'];
const PAID_STATUS_SQL = "('active','trialing','past_due')";
const RANK_SQL = (column: string) => `CASE ${column} WHEN 'socialite' THEN 1 WHEN 'premier' THEN 2 WHEN 'founder' THEN 3 ELSE 0 END`;

const TIER_DEFS = [
  { key: 'socialite' as const, rank: 1, title: 'Socialite', monthly: 500, description: 'Member feed, Socialite posts, Society rooms and member Live access.' },
  { key: 'premier' as const, rank: 2, title: 'Premier Socialite', monthly: 1500, description: 'Everything in Socialite plus Premier posts, collections, drops and private Live.' },
  { key: 'founder' as const, rank: 3, title: 'Founding Socialite', monthly: 3000, description: 'Everything in Premier plus Founder rooms, Q&A and founding designation.' }
] as const;

// creator_societies and society_tiers also live in db/schema.postgres.sql; they are repeated here so a fresh
// database (local SQLite, or PostgreSQL before `npm run db:migrate`) can open the Society. Same columns as there.
const SQLITE_SCHEMA = [
`CREATE TABLE IF NOT EXISTS creator_societies(
  id INTEGER PRIMARY KEY,
  owner INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  payouts_enabled INTEGER NOT NULL DEFAULT 0,
  is_live INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL
)`,
`CREATE TABLE IF NOT EXISTS society_tiers(
  id INTEGER PRIMARY KEY,
  society_id INTEGER NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,
  record_id INTEGER UNIQUE REFERENCES records(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  tier_rank INTEGER NOT NULL DEFAULT 1,
  product_id TEXT UNIQUE NOT NULL,
  price_id TEXT UNIQUE NOT NULL,
  created INTEGER NOT NULL
)`,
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
`CREATE TABLE IF NOT EXISTS creator_societies(id BIGSERIAL PRIMARY KEY,owner BIGINT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,slug TEXT UNIQUE NOT NULL,name TEXT NOT NULL,description TEXT NOT NULL,payouts_enabled BOOLEAN NOT NULL DEFAULT FALSE,is_live BOOLEAN NOT NULL DEFAULT FALSE,created BIGINT NOT NULL)`,
`CREATE TABLE IF NOT EXISTS society_tiers(id BIGSERIAL PRIMARY KEY,society_id BIGINT NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,record_id BIGINT UNIQUE REFERENCES records(id) ON DELETE CASCADE,title TEXT NOT NULL,description TEXT NOT NULL,amount_cents INTEGER NOT NULL,tier_rank INTEGER NOT NULL DEFAULT 1,product_id TEXT UNIQUE NOT NULL,price_id TEXT UNIQUE NOT NULL,created BIGINT NOT NULL)`,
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
let societySchemaReady = false;

function isSocietyOwnershipError(error: unknown) {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  const message = error instanceof Error ? error.message : String(error);
  return code === '42501' || /must be owner of/i.test(message);
}

type SocietyDdlObject =
  | { kind: 'relation'; name: string }
  | { kind: 'column'; table: string; name: string }
  | null;

function societyDdlObject(statement: string): SocietyDdlObject {
  const normalized = statement.replace(/\s+/g, ' ').trim();
  let match = normalized.match(/^CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([^\s(]+)/i);
  if (match) return { kind: 'relation', name: match[1] };
  match = normalized.match(/^CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+([^\s(]+)/i);
  if (match) return { kind: 'relation', name: match[1] };
  match = normalized.match(/^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?([^\s]+)\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+([^\s(]+)/i);
  if (match) return { kind: 'column', table: match[1], name: match[2] };
  return null;
}

async function societyDdlObjectExists(object: SocietyDdlObject) {
  if (!object) return false;
  if (object.kind === 'relation') {
    const row = await dbGet<{ present: boolean }>('SELECT to_regclass(?) IS NOT NULL AS present', [object.name]);
    return Boolean(row?.present);
  }
  const row = await dbGet<{ present: boolean }>(`
    SELECT EXISTS (
      SELECT 1
      FROM pg_attribute
      WHERE attrelid = to_regclass(?)
        AND attname = ?
        AND NOT attisdropped
    ) AS present
  `, [object.table, object.name]);
  return Boolean(row?.present);
}

async function runSocietyPostgresDdl(statement: string, index: number) {
  const object = societyDdlObject(statement);
  if (await societyDdlObjectExists(object)) return;

  const savepoint = `society_schema_statement_${index}`;
  await dbRun(`SAVEPOINT ${savepoint}`);
  try {
    await dbRun(statement);
    await dbRun(`RELEASE SAVEPOINT ${savepoint}`);
  } catch (error) {
    await dbRun(`ROLLBACK TO SAVEPOINT ${savepoint}`);
    await dbRun(`RELEASE SAVEPOINT ${savepoint}`);
    if (isSocietyOwnershipError(error) && await societyDdlObjectExists(object)) return;
    throw error;
  }
}

/**
 * Postgres: whether the Society is fully set up, meaning the base tables and every column added since the first release
 * (SOCIETY_COLUMNS) are present. A database set up by an earlier release has the tables but not the newer columns, and
 * gets them from the full setup below.
 */
async function societyPostgresSchemaReady() {
  const tables = await dbGet<{ ready: boolean }>("SELECT to_regclass('public.society_memberships') IS NOT NULL AND to_regclass('public.creator_societies') IS NOT NULL AS ready");
  if (!tables?.ready) return false;
  const names = [...new Set(SOCIETY_COLUMNS.map(([table]) => table))];
  const columns = await dbAll<{ table_name: string; column_name: string }>(
    `SELECT c.relname AS table_name, a.attname AS column_name
       FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
      WHERE a.attrelid IN (${names.map(() => 'to_regclass(?)::oid').join(',')}) AND a.attnum > 0 AND NOT a.attisdropped`,
    names
  );
  const present = new Set(columns.map(row => `${row.table_name}.${row.column_name}`));
  return SOCIETY_COLUMNS.every(([table, column]) => present.has(`${table}.${column}`));
}

export function ensureSocietySchema() {
  if (societySchemaReady) return Promise.resolve();
  schemaPromise ??= (async () => {
    await ensureDatabaseSchema();
    if (databaseMode() === 'postgres' && await societyPostgresSchemaReady()) {
      societySchemaReady = true;
      return;
    }

    const schema = databaseMode() === 'postgres' ? POSTGRES_SCHEMA : SQLITE_SCHEMA;
    if (databaseMode() === 'postgres') {
      await dbTransaction(async () => {
        let index = 0;
        for (const statement of schema) await runSocietyPostgresDdl(statement, index++);
        await addSocietyColumns(index);
        index += SOCIETY_COLUMNS.length;
        for (const statement of [
          'CREATE INDEX IF NOT EXISTS society_posts_feed ON society_posts(society_id,status,is_pinned,scheduled_for,created)',
          'CREATE INDEX IF NOT EXISTS society_threads_channel ON society_threads(society_id,channel_slug,pinned,created)',
          'CREATE INDEX IF NOT EXISTS society_comments_post ON society_post_comments(post_id,created)'
        ]) await runSocietyPostgresDdl(statement, index++);
        await dbRun('INSERT INTO society_live_gate(id,min_tier_rank,updated) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING', ['current', 0, now()]);
      });
    } else {
      for (const statement of schema) await dbRun(statement);
      await addSocietyColumns();
      await dbRun('CREATE INDEX IF NOT EXISTS society_posts_feed ON society_posts(society_id,status,is_pinned,scheduled_for,created)');
      await dbRun('CREATE INDEX IF NOT EXISTS society_threads_channel ON society_threads(society_id,channel_slug,pinned,created)');
      await dbRun('CREATE INDEX IF NOT EXISTS society_comments_post ON society_post_comments(post_id,created)');
      await dbRun('INSERT INTO society_live_gate(id,min_tier_rank,updated) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING', ['current', 0, now()]);
    }
    societySchemaReady = true;
  })().finally(() => { if (!societySchemaReady) schemaPromise = null; });
  return schemaPromise;
}

// Columns added after the first Society release; db/schema.society.postgres.sql adds the same ones.
const SOCIETY_COLUMNS: [table: string, column: string, sqlite: string, postgres: string][] = [
  ['society_memberships', 'cancel_at_period_end', 'INTEGER NOT NULL DEFAULT 0', 'INTEGER NOT NULL DEFAULT 0'],
  ['society_memberships', 'scheduled_tier', 'TEXT', 'TEXT'],
  ['society_memberships', 'scheduled_at', 'INTEGER', 'BIGINT'],
  ['society_memberships', 'joined', 'INTEGER', 'BIGINT'],
  ['society_memberships', 'welcomed_rank', 'INTEGER', 'INTEGER'],
  ['society_tiers', 'benefits', 'TEXT', 'TEXT'],
  ['society_tiers', 'welcome_note', 'TEXT', 'TEXT'],
  ['society_posts', 'members_only', 'INTEGER NOT NULL DEFAULT 0', 'INTEGER NOT NULL DEFAULT 0'],
  // 1 once members were told about the post; a scheduled post is 0 until it goes up. Existing posts count as told.
  ['society_posts', 'notified', 'INTEGER NOT NULL DEFAULT 1', 'INTEGER NOT NULL DEFAULT 1'],
  // The creator's front page: banner and profile images (society_media ids) and social links (a JSON list of URLs).
  ['creator_societies', 'banner_media_id', 'TEXT', 'TEXT'],
  ['creator_societies', 'avatar_media_id', 'TEXT', 'TEXT'],
  ['creator_societies', 'links', 'TEXT', 'TEXT']
];

async function addSocietyColumns(savepointOffset = 0) {
  if (databaseMode() === 'postgres') {
    for (const [index, [table, column, , type]] of SOCIETY_COLUMNS.entries()) {
      await runSocietyPostgresDdl(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} ${type}`, savepointOffset + index);
    }
    return;
  }
  for (const [table, column, type] of SOCIETY_COLUMNS) {
    const existing = new Set((await dbAll<{ name: string }>(`PRAGMA table_info(${table})`)).map(c => String(c.name)));
    if (!existing.has(column)) await dbRun(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
}

function flag(value: string | undefined) {
  return ['1', 'true', 'yes', 'on'].includes(String(value || '').trim().toLowerCase());
}

function societyAdminEmails() {
  return new Set(
    String(process.env.ADMIN_EMAILS || '')
      .split(/[\s,]+/)
      .map(email => email.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function isSocietyStaff(user: UserRow | null) {
  if (!user) return false;
  const role = String(user.role || '').toLowerCase();
  return Boolean(user.admin)
    || role === 'owner'
    || role === 'admin'
    || societyAdminEmails().has(String(user.email || '').trim().toLowerCase());
}

export function canUseSocietyViewAs(user: UserRow | null) {
  if (!isSocietyStaff(user)) return false;
  return process.env.NODE_ENV !== 'production' || flag(process.env.SOCIETY_VIEW_AS_ENABLED);
}

function requestedViewAs(request: Request) {
  const header = request.headers.get('x-society-view-as');
  const query = new URL(request.url).searchParams.get('viewAs');
  const value = String(header || query || '').toLowerCase() as SocietyTier;
  return Object.hasOwn(SOCIETY_TIER_RANK, value) ? value : null;
}

export type SocietyRow = DbRow & { id: number; owner: number; slug: string; name: string; description: string; banner_media_id?: string | null; avatar_media_id?: string | null; links?: string | null };

const SOCIETY_SLUG = 'sir-society';

/** The account SOCIETY_OWNER_HANDLE or SOCIETY_OWNER_EMAIL names (server-side settings), if either is set and exists. */
async function configuredSocietyOwner() {
  const handle = String(process.env.SOCIETY_OWNER_HANDLE || '').trim().replace(/^@/, '').toLowerCase();
  if (handle) {
    const byHandle = await dbGet<{ id: number }>('SELECT id FROM users WHERE LOWER(handle)=?', [handle]);
    if (byHandle) return byHandle;
  }
  const email = String(process.env.SOCIETY_OWNER_EMAIL || '').trim().toLowerCase();
  return email ? dbGet<{ id: number }>('SELECT id FROM users WHERE LOWER(email)=?', [email]) : null;
}

// The local sign-in bypass account (lib/auth.ts) is a stand-in for testing, never the Society's creator.
const LOCAL_TEST_HANDLE = 'local_test_admin';

/** The first real owner or admin account: the creator when no SOCIETY_OWNER_HANDLE / SOCIETY_OWNER_EMAIL is set. */
async function firstStaffOwner() {
  return dbGet<{ id: number }>(
    "SELECT id FROM users WHERE (role IN ('owner','admin') OR admin=?) AND LOWER(handle)<>? ORDER BY CASE WHEN role='owner' THEN 0 ELSE 1 END,id ASC LIMIT 1",
    [dbBool(true), LOCAL_TEST_HANDLE]
  );
}

export async function defaultSociety() {
  await ensureSocietySchema();
  const configured = await configuredSocietyOwner();
  // There is one SIR. Society, found by its slug. A configured owner takes it over (an existing Society keeps its
  // posts, members and collections). Without one, a Society held by the local test account passes to the first real
  // owner/admin, and a new Society starts with them.
  let society = await dbGet<SocietyRow>('SELECT * FROM creator_societies WHERE slug=?', [SOCIETY_SLUG]);
  let handover = configured;
  if (society && !handover) {
    const current = await dbGet<{ handle: string }>('SELECT handle FROM users WHERE id=?', [society.owner]);
    if (String(current?.handle || '').toLowerCase() === LOCAL_TEST_HANDLE) handover = await firstStaffOwner() ?? null;
  }
  if (society && handover && Number(society.owner) !== Number(handover.id)) {
    await dbRun('UPDATE creator_societies SET owner=? WHERE id=?', [handover.id, society.id]);
    society = await dbGet<SocietyRow>('SELECT * FROM creator_societies WHERE id=?', [society.id]);
  }
  if (!society) {
    // A local database with only the test account still opens; it hands over once a real owner/admin exists.
    const owner = configured ?? await firstStaffOwner()
      ?? await dbGet<{ id: number }>("SELECT id FROM users WHERE role IN ('owner','admin') OR admin=? ORDER BY id ASC LIMIT 1", [dbBool(true)]);
    if (!owner) throw new ApiError('Sir Society owner is not configured yet.', 503);
    const id = await dbInsert(
      'INSERT INTO creator_societies(owner,slug,name,description,payouts_enabled,is_live,created) VALUES(?,?,?,?,?,?,?)',
      [owner.id, SOCIETY_SLUG, 'SIR. Society', 'Culture, closer. Paid creator membership inside SIR Network.', dbBool(false), dbBool(false), now()]
    );
    society = await dbGet<SocietyRow>('SELECT * FROM creator_societies WHERE id=?', [id]);
    // Starter collections for a new Society only: the creator edits or deletes them, and they stay deleted.
    if (society) await ensureDefaultCollections(society.id);
  }
  if (!society) throw new ApiError('Sir Society could not be initialized.', 503);
  await ensureSocietyTiers(society.id);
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

let lastDueRun = 0;
/**
 * Membership changes that take effect on a date, as on Patreon: a downgrade starts at the next billing date (the
 * member keeps the higher level until then), and a cancelled membership keeps paid access to the end of the period
 * already paid for, then ends (there is no free membership). Stripe's renewal webhooks confirm both; this applies them on time
 * even if a webhook is late. It runs at most once a minute per server.
 */
async function applyDueMembershipChanges(force = false) {
  const t = now();
  if (!force && t - lastDueRun < 60) return;
  lastDueRun = t;
  await dbRun(
    `UPDATE society_memberships SET tier=scheduled_tier,tier_rank=${RANK_SQL('scheduled_tier')},
       tier_id=(SELECT st.id FROM society_tiers st WHERE st.society_id=society_memberships.society_id AND st.tier_rank=${RANK_SQL('society_memberships.scheduled_tier')} ORDER BY st.id LIMIT 1),
       scheduled_tier=NULL,scheduled_at=NULL,updated=?
     WHERE scheduled_tier IS NOT NULL AND scheduled_at IS NOT NULL AND scheduled_at<=? AND status IN ${PAID_STATUS_SQL}`,
    [t, t]
  );
  await dbRun(
    `UPDATE society_memberships SET status='inactive',tier='visitor',tier_rank=0,tier_id=NULL,cancel_at_period_end=0,scheduled_tier=NULL,scheduled_at=NULL,updated=?
     WHERE cancel_at_period_end=1 AND current_period_end IS NOT NULL AND current_period_end<=? AND status IN ${PAID_STATUS_SQL}`,
    [t, t]
  );
  await releaseScheduledPosts();
}

/** Scheduled posts whose time has come: members at their level get the new-post notification once. */
async function releaseScheduledPosts() {
  const due = await dbAll<DbRow>("SELECT p.id,p.society_id,p.min_tier_rank,s.owner FROM society_posts p JOIN creator_societies s ON s.id=p.society_id WHERE p.notified=0 AND p.status='published' AND p.scheduled_for<=?", [now()]);
  for (const post of due) {
    await dbRun('UPDATE society_posts SET notified=1 WHERE id=?', [post.id]);
    await notifyEligibleMembers(Number(post.society_id), Number(post.owner), Number(post.min_tier_rank || 0), 'society_post', Number(post.id));
  }
}

export async function membershipFor(userId: number | null, societyId: number) {
  if (!userId) return null;
  await ensureSocietySchema();
  await applyDueMembershipChanges();
  return dbGet<DbRow>('SELECT * FROM society_memberships WHERE user_id=? AND society_id=?', [userId, societyId]);
}

/** The same rows as membershipFor, for many accounts in one read. */
export async function membershipsFor(userIds: number[], societyId: number) {
  if (!userIds.length) return [];
  await ensureSocietySchema();
  await applyDueMembershipChanges();
  return dbAll<DbRow>(`SELECT * FROM society_memberships WHERE society_id=? AND user_id IN (${userIds.map(() => '?').join(',')})`, [societyId, ...userIds]);
}

/** 'paid' (a paying member, including during payment retries), 'free' (joined for free) or 'none'. */
export function membershipKind(membership: DbRow | null | undefined): 'paid' | 'free' | 'none' {
  const status = String(membership?.status || '');
  if (PAID_STATUSES.includes(status) && Number(membership?.tier_rank || 0) >= 1) return 'paid';
  if (status === 'free') return 'free';
  return 'none';
}

export async function societyViewerContext(request: Request, user: UserRow | null, societyId: number) {
  const membership = await membershipFor(user?.id || null, societyId);
  const kind = membershipKind(membership);
  const realTier: SocietyTier = kind === 'paid' ? String(membership?.tier || 'visitor') as SocietyTier : kind === 'free' ? 'free' : 'visitor';
  const realRank = kind === 'paid' ? Number(membership?.tier_rank || 0) : 0;
  const viewAs = canUseSocietyViewAs(user) ? requestedViewAs(request) : null;
  const society = await dbGet<{ owner: number }>('SELECT owner FROM creator_societies WHERE id=?', [societyId]);
  const isOwner = Boolean(user && society && Number(user.id) === Number(society.owner));
  const isCreator = Boolean(user && (isOwner || isSocietyStaff(user)));
  // The creator sees everything they publish; View As (owner QA) still previews a member level.
  const tier = viewAs || (isCreator ? 'admin' : realTier);
  const tierRank = viewAs ? SOCIETY_TIER_RANK[viewAs] : isCreator ? SOCIETY_TIER_RANK.admin : realRank;
  // Members (free or paid) open free-member posts; signed-out visitors and non-members do not.
  const isMember = viewAs ? viewAs !== 'visitor' : isCreator || kind !== 'none';
  return {
    user,
    membership,
    kind,
    tier,
    tierRank,
    isMember,
    realTier,
    realRank,
    viewAs,
    canViewAs: canUseSocietyViewAs(user),
    isOwner,
    ownerId: society ? Number(society.owner) : null,
    isCreator
  };
}

type ViewerContext = Awaited<ReturnType<typeof societyViewerContext>>;

/** Whether a level allows a post: its minimum level, and for a free-member post, membership of any kind. */
function levelOpens(context: Pick<ViewerContext, 'tierRank' | 'isMember'>, minRank: number, membersOnly: unknown) {
  return context.tierRank >= minRank && (!Number(membersOnly || 0) || context.isMember);
}

/** A published post of this Society that the viewer may open: by level, a post purchase, or its collection's purchase. */
export async function requirePostAccess(request: Request, user: UserRow | null, societyId: number, postId: number) {
  const post = await dbGet<DbRow>("SELECT id,collection_id,min_tier_rank,members_only FROM society_posts WHERE id=? AND society_id=? AND status='published' AND scheduled_for<=?", [postId, societyId, now()]);
  if (!post) throw new ApiError('Post unavailable.', 404);
  const context = await societyViewerContext(request, user, societyId);
  if (levelOpens(context, Number(post.min_tier_rank || 0), post.members_only)) return;
  const unlocks = await unlockedTargetKeys(user?.id || null, societyId);
  if (unlocks.has(`post:${postId}`) || (post.collection_id != null && unlocks.has(`collection:${post.collection_id}`))) return;
  throw new ApiError('Membership or purchase required.', 403);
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

async function commentOutputs(postId: number, viewerId: number) {
  await ensureContentReports();
  const rows = await dbAll<DbRow>(
    `SELECT c.id,c.body,c.created,u.id AS user_id,u.name,u.handle,u.avatar_url,
      COALESCE(m.tier,'visitor') AS tier,COALESCE(m.tier_rank,0) AS tier_rank
     FROM society_post_comments c JOIN users u ON u.id=c.user_id
     LEFT JOIN society_memberships m ON m.user_id=u.id
     WHERE c.post_id=? AND NOT ${removedByReport('society_comment', 'c.id')} AND NOT ${hiddenAccount('c.user_id')} AND NOT ${blockedPair('c.user_id')} ORDER BY c.id ASC`, [postId, viewerId, viewerId]
  );
  return rows.map(row => ({ id:Number(row.id), body:String(row.body), created:Number(row.created), author:{ id:Number(row.user_id), name:String(row.name), handle:String(row.handle), avatar:String(row.avatar_url||''), tier:String(row.tier||'visitor'), tierRank:Number(row.tier_rank||0) } }));
}

async function pollOutput(postId: number, userId: number | null) {
  const [options, vote] = await Promise.all([
    dbAll<DbRow>(`SELECT o.id,o.label,o.sort_order,COUNT(v.user_id) AS votes FROM society_poll_options o LEFT JOIN society_poll_votes v ON v.option_id=o.id AND NOT ${testAccount('v.user_id')} WHERE o.post_id=? GROUP BY o.id ORDER BY o.sort_order ASC,o.id ASC`, [postId]),
    userId ? dbGet<{ option_id: number }>('SELECT option_id FROM society_poll_votes WHERE post_id=? AND user_id=?', [postId, userId]) : Promise.resolve(null)
  ]);
  return { options: options.map(o => ({ id:Number(o.id), label:String(o.label), votes:Number(o.votes||0) })), myVote: vote ? Number(vote.option_id) : null };
}

export async function listSocietyPosts(request: Request, user: UserRow | null, societyId: number) {
  await ensureContentReports();
  const context = await societyViewerContext(request, user, societyId);
  const unlocks = await unlockedTargetKeys(user?.id || null, societyId);
  const rows = await dbAll<DbRow>(
    `SELECT p.*,pl.body,pl.media_id,c.slug AS collection_slug,
      (SELECT COUNT(*) FROM society_post_likes l WHERE l.post_id=p.id AND NOT ${testAccount('l.user_id')}) AS likes_count,
      (SELECT COUNT(*) FROM society_post_comments pc WHERE pc.post_id=p.id AND NOT ${removedByReport('society_comment', 'pc.id')} AND NOT ${hiddenAccount('pc.user_id')}) AS comments_count,
      CASE WHEN ?=0 THEN FALSE ELSE EXISTS(SELECT 1 FROM society_post_likes l WHERE l.post_id=p.id AND l.user_id=?) END AS liked_by_me,
      CASE WHEN ?=0 THEN FALSE ELSE EXISTS(SELECT 1 FROM society_post_saves s WHERE s.post_id=p.id AND s.user_id=?) END AS saved_by_me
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
    const membersOnly = Boolean(Number(row.members_only || 0));
    const unlocked = levelOpens(context, minRank, membersOnly) || unlocks.has(`post:${postId}`) || (collectionId ? unlocks.has(`collection:${collectionId}`) : false);
    const type = String(row.type);
    return {
      id: postId, type, title:String(row.title), teaser:String(row.teaser||''), body: unlocked ? String(row.body||'') : undefined,
      minTierRank:minRank, membersOnly, oneTimePriceCents: row.one_time_price_cents == null ? null : Number(row.one_time_price_cents),
      isPinned:Boolean(row.is_pinned), collectionId, collectionSlug:String(row.collection_slug||''), created:Number(row.created),
      likesCount:Number(row.likes_count||0), commentsCount:Number(row.comments_count||0), likedByMe:Boolean(row.liked_by_me), savedByMe:Boolean(row.saved_by_me),
      unlocked,
      // True on a locked post too, so the page can show a locked preview. The file itself stays behind requirePostAccess and
      // societyMediaForPost.
      hasMedia: Boolean(row.media_id),
      poll: type === 'poll' && unlocked ? await pollOutput(postId, user?.id || null) : null,
      comments: unlocked ? await commentOutputs(postId, Number(user?.id || 0)) : []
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
  refuseObjectionable(clean);
  const id = await dbInsert('INSERT INTO society_post_comments(post_id,user_id,body,created) VALUES(?,?,?,?)', [postId, user.id, clean, now()]);
  return { id, comments: await commentOutputs(postId, Number(user.id)) };
}

export async function createSocietyPost(user: UserRow, societyId: number, input: Record<string, unknown>) {
  const type = String(input.type || 'text').toLowerCase();
  if (!['text','video','audio','image','poll'].includes(type)) throw new ApiError('Unsupported post type.', 400);
  const title = String(input.title || '').trim();
  const teaser = String(input.teaser || '').trim();
  const body = String(input.body || '').trim();
  if (!title || title.length > 180 || body.length > 30_000 || teaser.length > 500) throw new ApiError('Invalid post content.', 400);
  refuseObjectionable(title, body, teaser);
  // Audiences are Public (0) or a paid level. An old members-only request goes to the first paid level, never to Public.
  const minTierRank = Math.max(input.membersOnly === true ? 1 : 0, Math.min(3, Math.trunc(Number(input.minTierRank || 0))));
  const price = input.oneTimePriceCents == null || input.oneTimePriceCents === '' ? null : Number(input.oneTimePriceCents);
  if (price != null && (!Number.isInteger(price) || price < 100 || price > 100_000)) throw new ApiError('One-time price must be between $1 and $1,000.', 400);
  const collectionId = input.collectionId ? Number(input.collectionId) : null;
  const scheduledFor = input.scheduledFor ? Number(input.scheduledFor) : now();
  const mediaId = input.mediaId ? String(input.mediaId) : null;
  if (mediaId && !await dbGet('SELECT 1 AS ok FROM society_media WHERE id=? AND owner=?', [mediaId, user.id])) throw new ApiError('Media upload unavailable.', 404);
  return dbTransaction(async () => {
    const id = await dbInsert('INSERT INTO society_posts(society_id,collection_id,type,title,teaser,min_tier_rank,members_only,notified,one_time_price_cents,is_pinned,scheduled_for,status,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [societyId, collectionId, type, title, teaser, minTierRank, 0, scheduledFor <= now() ? 1 : 0, price, dbBool(Boolean(input.isPinned)), scheduledFor, 'published', now(), now()]);
    await dbRun('INSERT INTO society_post_payloads(post_id,body,media_id) VALUES(?,?,?)', [id, body, mediaId]);
    if (type === 'poll') {
      const options = Array.isArray(input.pollOptions) ? input.pollOptions.map(v => String(v).trim()).filter(Boolean).slice(0, 10) : [];
      if (options.length < 2) throw new ApiError('Polls require at least two options.', 400);
      refuseObjectionable(...options);
      for (let i = 0; i < options.length; i++) await dbInsert('INSERT INTO society_poll_options(post_id,label,sort_order) VALUES(?,?,?)', [id, options[i].slice(0, 160), i]);
    }
    // A scheduled post notifies members when it goes up (releaseScheduledPosts), not ahead of time.
    if (scheduledFor <= now()) await notifyEligibleMembers(societyId, user.id, minTierRank, 'society_post', id);
    return { id };
  });
}

export async function updateSocietyPost(user: UserRow, postId: number, input: Record<string, unknown>) {
  const owned = await dbGet<{ society_id:number }>('SELECT p.society_id FROM society_posts p JOIN creator_societies s ON s.id=p.society_id WHERE p.id=? AND s.owner=?', [postId, user.id]);
  if (!owned && !user.admin && !['owner','admin'].includes(String(user.role||''))) throw new ApiError('Only the creator may edit this post.', 403);
  refuseObjectionable(input.title, input.teaser, input.body);
  if (typeof input.isPinned === 'boolean') await dbRun('UPDATE society_posts SET is_pinned=?,updated=? WHERE id=?', [dbBool(input.isPinned), now(), postId]);
  if (typeof input.title === 'string') await dbRun('UPDATE society_posts SET title=?,updated=? WHERE id=?', [input.title.trim().slice(0,180), now(), postId]);
  if (typeof input.teaser === 'string') await dbRun('UPDATE society_posts SET teaser=?,updated=? WHERE id=?', [input.teaser.trim().slice(0,500), now(), postId]);
  if (typeof input.body === 'string') await dbRun('UPDATE society_post_payloads SET body=? WHERE post_id=?', [input.body.trim().slice(0,30_000), postId]);
  if (input.minTierRank !== undefined) {
    const requested = Math.trunc(Number(input.minTierRank));
    if (!Number.isInteger(requested) || requested < 0 || requested > 3) throw new ApiError('Invalid audience.', 400);
    const rank = input.membersOnly === true ? Math.max(1, requested) : requested;
    await dbRun('UPDATE society_posts SET min_tier_rank=?,members_only=?,updated=? WHERE id=?', [rank, 0, now(), postId]);
  }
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
  const bytes = await cleanUpload(file);
  await dbRun('INSERT INTO society_media(id,owner,name,mime,bytes,data,created) VALUES(?,?,?,?,?,?,?)', [id, user.id, file.name.slice(0,180), file.type, bytes.length, bytes, now()]);
  return { id, name:file.name, mime:file.type, bytes:bytes.length };
}

export async function societyMediaForPost(request: Request, user: UserRow | null, postId: number) {
  const society = await defaultSociety();
  const context = await societyViewerContext(request, user, society.id);
  const row = await dbGet<DbRow>('SELECT p.id,p.collection_id,p.min_tier_rank,p.members_only,p.status,p.scheduled_for,pl.media_id,m.mime,m.bytes,m.data FROM society_posts p JOIN society_post_payloads pl ON pl.post_id=p.id JOIN society_media m ON m.id=pl.media_id WHERE p.id=? AND p.society_id=?', [postId, society.id]);
  // Like the post itself, its media opens only once it is published and its time has come. The creator can open it earlier.
  if (!row || (!context.isCreator && (String(row.status) !== 'published' || Number(row.scheduled_for) > now()))) throw new ApiError('Media unavailable.', 404);
  const unlocks = await unlockedTargetKeys(user?.id || null, society.id);
  const unlocked = levelOpens(context, Number(row.min_tier_rank||0), row.members_only) || unlocks.has(`post:${postId}`) || (row.collection_id && unlocks.has(`collection:${row.collection_id}`));
  if (!unlocked) throw new ApiError('Membership or purchase required.', 403);
  return { mime:String(row.mime), bytes:Number(row.bytes), data:row.data as Uint8Array };
}

export async function listSocietyThreads(request: Request, user: UserRow | null, societyId: number) {
  await ensureContentReports();
  const context = await societyViewerContext(request, user, societyId);
  const rows = await dbAll<DbRow>(`SELECT t.*,u.name,u.handle,u.avatar_url FROM society_threads t JOIN users u ON u.id=t.user_id WHERE t.society_id=? AND t.min_tier_rank<=? AND NOT ${removedByReport('society_thread', 't.id')} AND NOT ${suspendedAccount('t.user_id')} AND NOT ${blockedPair('t.user_id')} ORDER BY t.pinned DESC,t.created DESC`, [societyId, context.tierRank, Number(user?.id || 0), Number(user?.id || 0)]);
  return Promise.all(rows.map(async row => ({
    id:Number(row.id), channelSlug:String(row.channel_slug), title:String(row.title), body:String(row.body), minTierRank:Number(row.min_tier_rank), pinned:Boolean(row.pinned), created:Number(row.created),
    author:{ id:Number(row.user_id), name:String(row.name), handle:String(row.handle), avatar:String(row.avatar_url||'') },
    replies:(await dbAll<DbRow>(`SELECT r.id,r.user_id,r.body,r.created,u.name,u.handle,u.avatar_url FROM society_thread_replies r JOIN users u ON u.id=r.user_id WHERE r.thread_id=? AND NOT ${removedByReport('society_reply', 'r.id')} AND NOT ${suspendedAccount('r.user_id')} AND NOT ${blockedPair('r.user_id')} ORDER BY r.id ASC`,[row.id, Number(user?.id || 0), Number(user?.id || 0)])).map(r=>({id:Number(r.id),body:String(r.body),created:Number(r.created),author:{id:Number(r.user_id),name:String(r.name),handle:String(r.handle),avatar:String(r.avatar_url||'')}}))
  })));
}

/** Who wrote a Society comment, discussion or reply, or null when it is gone or this member's level does not open it. */
export async function societyContentAuthor(request: Request, user: UserRow, kind: 'society_comment' | 'society_thread' | 'society_reply', id: number) {
  const society = await defaultSociety();
  if (kind === 'society_comment') {
    const comment = await dbGet<{ user_id: number; post_id: number }>(`SELECT c.user_id,c.post_id FROM society_post_comments c WHERE c.id=? AND NOT ${removedByReport(kind, 'c.id')}`, [id]);
    if (!comment) return null;
    await requirePostAccess(request, user, society.id, Number(comment.post_id));
    return Number(comment.user_id);
  }
  const [from, column] = kind === 'society_thread' ? ['society_threads t', 't'] : ['society_thread_replies r JOIN society_threads t ON t.id=r.thread_id', 'r'];
  const entry = await dbGet<{ user_id: number; min_tier_rank: number }>(`SELECT ${column}.user_id,t.min_tier_rank FROM ${from} WHERE ${column}.id=? AND t.society_id=? AND NOT ${removedByReport(kind, `${column}.id`)}`, [id, society.id]);
  if (!entry || (await societyViewerContext(request, user, society.id)).tierRank < Number(entry.min_tier_rank)) return null;
  return Number(entry.user_id);
}

export async function createSocietyThread(user: UserRow, societyId:number, input:Record<string,unknown>, tierRank:number) {
  const minTierRank=Math.max(1,Math.min(3,Number(input.minTierRank||1)));
  if (tierRank < minTierRank) throw new ApiError('Your membership does not include this room.',403);
  const channel=String(input.channelSlug||'general').trim().slice(0,80), title=String(input.title||'').trim().slice(0,180), body=String(input.body||'').trim().slice(0,8000);
  if(!title||!body) throw new ApiError('Thread title and body are required.',400);
  refuseObjectionable(title,body);
  return { id: await dbInsert('INSERT INTO society_threads(society_id,channel_slug,user_id,min_tier_rank,title,body,pinned,created) VALUES(?,?,?,?,?,?,?,?)',[societyId,channel,user.id,minTierRank,title,body,dbBool(false),now()]) };
}

export async function addSocietyThreadReply(user:UserRow,threadId:number,body:string,tierRank:number){
  const thread=await dbGet<{min_tier_rank:number}>('SELECT min_tier_rank FROM society_threads WHERE id=?',[threadId]);
  if(!thread) throw new ApiError('Thread unavailable.',404);
  if(tierRank<Number(thread.min_tier_rank)) throw new ApiError('Your membership does not include this room.',403);
  const clean=body.trim().slice(0,8000); if(!clean) throw new ApiError('Reply is required.',400);
  refuseObjectionable(clean);
  return { id:await dbInsert('INSERT INTO society_thread_replies(thread_id,user_id,body,created) VALUES(?,?,?,?)',[threadId,user.id,clean,now()]) };
}

export async function notifyEligibleMembers(societyId:number, actorId:number, minTierRank:number, kind:string, objectId:number){
  const rows=await dbAll<{user_id:number}>(`SELECT user_id FROM society_memberships WHERE society_id=? AND ((status IN ${PAID_STATUS_SQL} AND tier_rank>=?) OR (status='free' AND ?=0))`,[societyId,minTierRank,minTierRank]);
  for(const row of rows){ if(Number(row.user_id)===actorId) continue; await dbRun('INSERT INTO social_notices(recipient,actor,kind,object_id,created) VALUES(?,?,?,?,?)',[row.user_id,actorId,kind,objectId,now()]); }
}

/** Creator-update audiences: every paid member (Socialite and up), Premier and up, or Founding only. */
const MASS_AUDIENCE: Record<string,string> = {
  all: `status IN ${PAID_STATUS_SQL} AND tier_rank>=1`, // What the API uses when no audience is given.
  socialite: `status IN ${PAID_STATUS_SQL} AND tier_rank>=1`,
  premier: `status IN ${PAID_STATUS_SQL} AND tier_rank>=2`,
  founder: `status IN ${PAID_STATUS_SQL} AND tier_rank>=3`
};

/** A creator update to members. It comes from the Society owner's account, so members find it in their thread with the creator. */
export async function massMessageSociety(_user:UserRow,societyId:number,audience:string,body:string){
  const clean=body.trim().slice(0,4000); if(!clean) throw new ApiError('Message is required.',400);
  const filter=MASS_AUDIENCE[audience]; if(!filter) throw new ApiError('Choose who gets the update.',400);
  refuseObjectionable(clean);
  const ownerId=await societyOwnerId(societyId);
  await applyDueMembershipChanges(true);
  const rows=await dbAll<{user_id:number}>(`SELECT user_id FROM society_memberships WHERE society_id=? AND ${filter}`,[societyId]);
  let sent=0;
  for(const row of rows){
    const recipient=Number(row.user_id); if(recipient===ownerId||await isBlocked(ownerId,recipient)) continue;
    const id=await dbInsert('INSERT INTO direct_messages(sender,recipient,body,created,kind,media,shared_record_id) VALUES(?,?,?,?,?,?,?)',[ownerId,recipient,clean,now(),'text','',null]);
    await createNotice(recipient,ownerId,'message',id); sent++;
  }
  return { sent };
}

async function societyOwnerId(societyId:number){
  const row=await dbGet<{owner:number}>('SELECT owner FROM creator_societies WHERE id=?',[societyId]);
  if(!row) throw new ApiError('Sir Society is unavailable.',503);
  return Number(row.owner);
}

async function activeMember(userId:number,societyId:number){
  return dbGet<DbRow>(`SELECT u.id,u.name,u.handle,u.avatar_url,m.tier,m.tier_rank,m.status FROM society_memberships m JOIN users u ON u.id=m.user_id WHERE m.user_id=? AND m.society_id=? AND (m.status IN ${PAID_STATUS_SQL} OR m.status='free')`,[userId,societyId]);
}

/**
 * Society messages run between members and the creator (the Society owner), whatever either side's Social message
 * settings say: direct creator access is part of membership. Blocks still apply.
 * A member sees their thread with the creator; the owner sees one conversation per member.
 */
export async function societyMessages(request:Request,user:UserRow,societyId:number,peerId?:number){
  const context=await societyViewerContext(request,user,societyId);
  const ownerId=await societyOwnerId(societyId);
  if(context.isOwner){
    if(peerId){
      if(await isBlocked(user.id,peerId)) throw new ApiError('Conversation unavailable.',404);
      const thread=await listThread(user,peerId);
      await markThreadRead(user,peerId);
      const peer=await dbGet<DbRow>('SELECT id,name,handle,avatar_url FROM users WHERE id=?',[peerId]);
      if(!peer) throw new ApiError('Account unavailable.',404);
      const member=await activeMember(peerId,societyId);
      return {role:'owner' as const,peer:{id:Number(peer.id),name:String(peer.name),handle:String(peer.handle),avatar:String(peer.avatar_url||''),tierRank:Number(member?.tier_rank||0)},canSend:Boolean(member),items:thread.items};
    }
    const rows=await dbAll<DbRow>(`SELECT u.id,u.name,u.handle,u.avatar_url,m.tier_rank,m.status,
        (SELECT MAX(d.id) FROM direct_messages d WHERE d.removed=? AND ((d.sender=u.id AND d.recipient=?) OR (d.sender=? AND d.recipient=u.id))) AS last_id,
        (SELECT COUNT(*) FROM direct_messages d WHERE d.removed=? AND d.sender=u.id AND d.recipient=? AND d.read_at IS NULL) AS unread
      FROM society_memberships m JOIN users u ON u.id=m.user_id WHERE m.society_id=? AND u.id<>?`,[dbBool(false),ownerId,ownerId,dbBool(false),ownerId,societyId,ownerId]);
    const lastIds=rows.map(r=>Number(r.last_id||0)).filter(Boolean);
    const lasts=new Map<number,DbRow>();
    for(const id of lastIds){ const m=await dbGet<DbRow>('SELECT id,sender,body,created FROM direct_messages WHERE id=?',[id]); if(m) lasts.set(id,m); }
    const conversations=rows.filter(r=>r.last_id).map(r=>{const last=lasts.get(Number(r.last_id));return {peer:{id:Number(r.id),name:String(r.name),handle:String(r.handle),avatar:String(r.avatar_url||''),tierRank:Number(r.tier_rank||0),active:PAID_STATUSES.includes(String(r.status))||String(r.status)==='free'},unread:Number(r.unread||0),last:last?{body:String(last.body),created:Number(last.created),fromMember:Number(last.sender)!==ownerId}:null};})
      .sort((a,b)=>(b.last?.created||0)-(a.last?.created||0));
    return {role:'owner' as const,conversations};
  }
  const canSend=context.tierRank>=1;
  if(await isBlocked(user.id,ownerId)) return {role:'member' as const,canSend:false,items:[]};
  const thread=await listThread(user,ownerId);
  await markThreadRead(user,ownerId);
  return {role:'member' as const,canSend,items:thread.items};
}

export async function sendSocietyMessage(request:Request,user:UserRow,societyId:number,input:Record<string,unknown>){
  const body=String(input.body||'').trim();
  if(!body||body.length>4000) throw new ApiError('Message must be between 1 and 4000 characters.',400);
  const context=await societyViewerContext(request,user,societyId);
  const ownerId=await societyOwnerId(societyId);
  let recipient:number;
  if(context.isOwner){
    recipient=Number(input.recipientId||0);
    if(!Number.isSafeInteger(recipient)||recipient<1||recipient===ownerId) throw new ApiError('Choose a member to message.',400);
    if(!await activeMember(recipient,societyId)) throw new ApiError('Only active members can be messaged from the Society.',403);
  } else {
    if(context.tierRank<1) throw new ApiError('Messaging the creator is a Socialite benefit. Join to message the creator.',403);
    recipient=ownerId;
  }
  if(await isBlocked(user.id,recipient)) throw new ApiError('Messaging is unavailable for this account.',403);
  refuseObjectionable(body);
  const id=await dbInsert('INSERT INTO direct_messages(sender,recipient,body,created,kind,media,shared_record_id) VALUES(?,?,?,?,?,?,?)',[user.id,recipient,body,now(),'text','',null]);
  await createNotice(recipient,user.id,'message',id);
  return {id};
}

function slugify(value:string){ return value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,60)||'collection'; }

export async function createSocietyCollection(societyId:number,input:Record<string,unknown>){
  const title=String(input.title||'').trim(), description=String(input.description||'').trim();
  if(!title||title.length>120||description.length>500) throw new ApiError('Collection title (up to 120 characters) and description (up to 500) are required.',400);
  const minTierRank=Math.max(0,Math.min(3,Math.trunc(Number(input.minTierRank||0))));
  const price=input.oneTimePriceCents==null||input.oneTimePriceCents===''?null:Number(input.oneTimePriceCents);
  if(price!=null&&(!Number.isInteger(price)||price<100||price>100_000)) throw new ApiError('One-time price must be between $1 and $1,000.',400);
  const base=slugify(title); let slug=base;
  for(let n=2;await dbGet('SELECT 1 AS ok FROM society_collections WHERE society_id=? AND slug=?',[societyId,slug]);n++) slug=`${base}-${n}`;
  const id=await dbInsert('INSERT INTO society_collections(society_id,slug,title,description,min_tier_rank,one_time_price_cents,created) VALUES(?,?,?,?,?,?,?)',[societyId,slug,title,description,minTierRank,price,now()]);
  return {id,slug};
}

/** What each level includes until the creator edits it in Creator Studio. Higher levels include everything below them. */
export const SOCIETY_BENEFITS = [
  { rank: 1, items: ['Member-only feed and Socialite posts', 'Society discussion rooms', 'Member Live access', 'Direct messages with the creator'] },
  { rank: 2, items: ['Everything in Socialite', 'Premier posts and collections', 'Private drops and Premier Live', 'Premier Socialite Digital Drop'] },
  { rank: 3, items: ['Everything in Premier', 'Founding Socialite badge', 'Private Q&A and the Founder Room', 'Founding Socialite Welcome Pack'] }
] as const;

export function tierBenefits(row:DbRow){
  try { const list=cleanBenefits(JSON.parse(String(row.benefits||'null'))); if(list) return list; } catch { /* stored text that is not a list */ }
  return [...(SOCIETY_BENEFITS.find(b=>b.rank===Number(row.tier_rank))?.items||[])];
}

async function memberPerks(userId:number|null,societyId:number){
  if(!userId) return [];
  return (await dbAll<DbRow>('SELECT id,tier,benefit_label,status,due_at,updated FROM society_benefit_fulfillments WHERE user_id=? AND society_id=? ORDER BY id ASC',[userId,societyId]))
    .map(r=>({id:Number(r.id),tier:String(r.tier),label:String(r.benefit_label),status:String(r.status),dueAt:r.due_at?Number(r.due_at):null,updated:Number(r.updated)}));
}

/** Media bytes as a response, with byte ranges: Safari and iOS will only play video and audio that can seek. */
export function societyMediaResponse(request:Request,media:{mime:string;bytes:number;data:Uint8Array}){
  const data=Buffer.from(media.data); const size=data.length;
  const headers={'Content-Type':media.mime,'Accept-Ranges':'bytes','Cache-Control':'private, no-store'};
  const range=/^bytes=(\d*)-(\d*)$/.exec(String(request.headers.get('range')||'').trim());
  if(range&&(range[1]||range[2])){
    const start=range[1]?Number(range[1]):Math.max(0,size-Number(range[2]));
    const end=range[1]&&range[2]?Math.min(Number(range[2]),size-1):size-1;
    if(start>=size||start>end) return new Response(null,{status:416,headers:{...headers,'Content-Range':`bytes */${size}`}});
    return new Response(data.subarray(start,end+1),{status:206,headers:{...headers,'Content-Range':`bytes ${start}-${end}/${size}`,'Content-Length':String(end-start+1)}});
  }
  return new Response(data,{headers:{...headers,'Content-Length':String(size)}});
}

export async function listBenefits(societyId:number){
  const rows=await dbAll<DbRow>('SELECT b.*,u.name FROM society_benefit_fulfillments b JOIN users u ON u.id=b.user_id WHERE b.society_id=? ORDER BY CASE b.status WHEN \'pending\' THEN 0 WHEN \'in_progress\' THEN 1 WHEN \'shipped\' THEN 2 ELSE 3 END,b.id ASC',[societyId]);
  return rows.map(r=>({id:Number(r.id),member:{name:String(r.name)},tier:String(r.tier),benefitLabel:String(r.benefit_label),status:String(r.status),dueAt:r.due_at?Number(r.due_at):null,updated:Number(r.updated)}));
}

export async function advanceBenefit(id:number){
  const row=await dbGet<{status:string}>('SELECT status FROM society_benefit_fulfillments WHERE id=?',[id]); if(!row) throw new ApiError('Benefit unavailable.',404);
  const flow=['pending','in_progress','shipped','completed']; const next=flow[Math.min(flow.indexOf(String(row.status))+1,flow.length-1)];
  await dbRun('UPDATE society_benefit_fulfillments SET status=?,updated=? WHERE id=?',[next,now(),id]); return {status:next};
}

export async function societyLiveState(request:Request,user:UserRow|null,societyId:number){
  const context=await societyViewerContext(request,user,societyId);
  const live=await dbGet<DbRow>('SELECT is_live,current_state,playback_url,publish_status,playback_status FROM live_stream_state WHERE id=?',['current_event']);
  if(!live?.is_live) await expireSocietyLiveGate();
  const gate=await dbGet<{min_tier_rank:number}>('SELECT min_tier_rank FROM society_live_gate WHERE id=?',['current']);
  const minTierRank=Number(gate?.min_tier_rank||0),isLive=Boolean(live?.is_live);
  return {isLive,minTierRank,allowed:isLive&&context.tierRank>=minTierRank,requiredTier:tierForRank(minTierRank),viewerUrl:'/live/stream',hubUrl:'/live/hub',state:String(live?.current_state||'offline')};
}

export async function setSocietyLiveGate(user:UserRow,minTierRank:number){
  if(!Number.isInteger(minTierRank)||minTierRank<0||minTierRank>3) throw new ApiError('Invalid Live tier.',400);
  const previous=await dbGet<{min_tier_rank:number}>('SELECT min_tier_rank FROM society_live_gate WHERE id=?',['current']);
  if(Number(previous?.min_tier_rank ?? 0)===minTierRank) return {minTierRank};
  await dbRun('INSERT INTO society_live_gate(id,min_tier_rank,updated_by,updated) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET min_tier_rank=excluded.min_tier_rank,updated_by=excluded.updated_by,updated=excluded.updated',['current',minTierRank,user.id,now()]);
  // A live that becomes members-only leaves YouTube and the other platforms at once.
  if(minTierRank>0) await stopRelay();
  if(minTierRank>0){const society=await defaultSociety(); await notifyEligibleMembers(society.id,user.id,minTierRank,'society_live',0);}
  return {minTierRank};
}

export function tierForRank(rank:number):SocietyTier { return rank>=99?'admin':rank>=3?'founder':rank>=2?'premier':rank>=1?'socialite':'visitor'; }

export async function societyInvoices(userId:number){
  return (await dbAll<DbRow>('SELECT * FROM society_invoices WHERE user_id=? ORDER BY created DESC',[userId])).map(r=>({id:String(r.id),amountPaidCents:Number(r.amount_paid_cents),currency:String(r.currency),description:String(r.description||''),hostedInvoiceUrl:String(r.hosted_invoice_url||''),created:Number(r.created)}));
}

export async function societyState(request:Request){
  const society=await defaultSociety();
  const user=await currentUser(request);
  const context=await societyViewerContext(request,user,society.id);
  const { societyPrices } = await import('@/lib/society-stripe');
  const [posts,collections,threads,live,invoices,tierRows,prices,owner]=await Promise.all([
    listSocietyPosts(request,user,society.id),listSocietyCollections(request,user,society.id),listSocietyThreads(request,user,society.id),societyLiveState(request,user,society.id),user?societyInvoices(user.id):[],
    dbAll<DbRow>('SELECT id,title,description,amount_cents,tier_rank,benefits,welcome_note FROM society_tiers WHERE society_id=? ORDER BY tier_rank ASC,id ASC',[society.id]),
    societyPrices(),
    // The creator's SIR. Social name and photo, which the front page falls back to when the Society's own are empty.
    dbGet<DbRow>('SELECT name,avatar_url FROM users WHERE id=?',[society.owner])
  ]);
  const membership=context.membership;
  const tiers=tierRows.map(t=>{
    const rank=Number(t.tier_rank), price=prices.byRank[rank];
    return {
      id:Number(t.id),title:String(t.title),description:String(t.description),tierRank:rank,benefits:tierBenefits(t),
      // What Stripe charges when its prices are configured; the stored amount otherwise (checkout is closed then).
      amountCents:price?.monthly??Number(t.amount_cents||0),annualCents:price?.annual??null,
      ...(context.isCreator?{welcomeNote:String(t.welcome_note||''),defaultWelcome:defaultWelcome(String(t.title))}:{})
    };
  });
  const paidTiers=tiers.filter(t=>t.tierRank>=1);
  return {
    society:{id:society.id,slug:society.slug,name:society.name,description:society.description,ownerId:society.owner,
      // Each upload gets its own address so a new image shows at once. With no banner the page uses Sir William's branding;
      // with no profile photo it uses the creator's SIR. Social photo, then that branding.
      bannerUrl:society.banner_media_id?`/api/society/page/banner?v=${society.banner_media_id}`:null,
      avatarUrl:society.avatar_media_id?`/api/society/page/avatar?v=${society.avatar_media_id}`:null,
      links:storedLinks(society.links),
      owner:owner?{name:String(owner.name||''),avatar:String(owner.avatar_url||'')}:null},
    viewer:{signedIn:Boolean(user),id:user?.id||null,name:user?.name||'',handle:user?.handle||'',avatar:user?.avatar_url||'',tier:context.tier,tierRank:context.tierRank,isMember:context.isMember,realTier:context.realTier,realRank:context.realRank,viewAs:context.viewAs,canViewAs:context.canViewAs,isCreator:context.isCreator,isOwner:context.isOwner},
    membership:membership&&context.kind!=='none'?{
      kind:context.kind,tier:String(membership.tier),tierRank:context.realRank,status:String(membership.status),
      billingInterval:context.kind==='paid'?String(membership.billing_interval||'monthly'):'',
      currentPeriodEnd:context.kind==='paid'&&membership.current_period_end?Number(membership.current_period_end):null,
      cancelAtPeriodEnd:context.kind==='paid'&&Boolean(Number(membership.cancel_at_period_end||0)),
      scheduledRank:context.kind==='paid'&&membership.scheduled_tier?SOCIETY_TIER_RANK[String(membership.scheduled_tier) as SocietyTier]||0:null,
      scheduledAt:context.kind==='paid'&&membership.scheduled_at?Number(membership.scheduled_at):null,
      rssToken:context.kind==='paid'?String(membership.rss_token||''):''
    }:null,
    checkoutReady:prices.ready,
    // Creator Studio's payments check (setting names and reasons, never values), for the creator and staff only.
    ...(context.isCreator?{paymentsSetup:prices.setup}:{}),
    tiers:paidTiers,
    posts,collections,threads,live,invoices,
    benefits:context.isCreator?await listBenefits(society.id):[],
    memberBenefits:paidTiers.map(t=>({rank:t.tierRank,title:t.title,items:t.benefits,included:context.tierRank>=t.tierRank})),
    perks:await memberPerks(user?.id||null,society.id)
  };
}

type MembershipInput = {
  userId:number; societyId:number; tier:SocietyTier; status:string; billingInterval?:string|null; customerId?:string|null;
  subscriptionId?:string|null; currentPeriodEnd?:number|null;
  /** Leave out to keep what is stored. */
  cancelAtPeriodEnd?:boolean; scheduledTier?:SocietyTier|null; scheduledAt?:number|null;
};

/**
 * Writes a member's state. Paid statuses keep the level; any other status ('free' after a paid membership ends, or
 * 'inactive' after leaving) holds no level. Fields left out keep their stored values.
 */
export async function grantMembership(input:MembershipInput){
  const existing=await dbGet<DbRow>('SELECT * FROM society_memberships WHERE user_id=?',[input.userId]);
  const paid=PAID_STATUSES.includes(input.status)&&(SOCIETY_TIER_RANK[input.tier]||0)>=1;
  const tier:SocietyTier=paid?input.tier:'visitor';
  const rank=paid?SOCIETY_TIER_RANK[tier]:0;
  const tierRow=rank?await dbGet<{id:number}>('SELECT id FROM society_tiers WHERE society_id=? AND tier_rank=? ORDER BY id LIMIT 1',[input.societyId,rank]):null;
  const keep=<T,>(value:T|undefined,stored:unknown)=>value===undefined?(stored??null) as T|null:value;
  const row={
    tier_id:tierRow?.id||null, tier, tier_rank:rank, status:input.status,
    billing_interval:paid?keep(input.billingInterval??undefined,existing?.billing_interval):null,
    stripe_customer_id:input.customerId||existing?.stripe_customer_id||null,
    stripe_subscription_id:input.subscriptionId||existing?.stripe_subscription_id||null,
    current_period_end:input.currentPeriodEnd||existing?.current_period_end||null,
    cancel_at_period_end:paid?(input.cancelAtPeriodEnd===undefined?Number(existing?.cancel_at_period_end||0):input.cancelAtPeriodEnd?1:0):0,
    scheduled_tier:paid?keep(input.scheduledTier,existing?.scheduled_tier):null,
    scheduled_at:paid?keep(input.scheduledAt,existing?.scheduled_at):null
  };
  if(existing){
    await dbRun(`UPDATE society_memberships SET society_id=?,tier_id=?,tier=?,tier_rank=?,billing_interval=?,status=?,stripe_customer_id=?,stripe_subscription_id=?,current_period_end=?,cancel_at_period_end=?,scheduled_tier=?,scheduled_at=?,joined=COALESCE(joined,?),updated=? WHERE user_id=?`,
      [input.societyId,row.tier_id,row.tier,row.tier_rank,row.billing_interval,row.status,row.stripe_customer_id,row.stripe_subscription_id,row.current_period_end,row.cancel_at_period_end,row.scheduled_tier,row.scheduled_at,Number(existing.updated||now()),now(),input.userId]);
  } else {
    await dbRun(`INSERT INTO society_memberships(user_id,society_id,tier_id,tier,tier_rank,billing_interval,status,stripe_customer_id,stripe_subscription_id,current_period_end,cancel_at_period_end,scheduled_tier,scheduled_at,rss_token,joined,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [input.userId,input.societyId,row.tier_id,row.tier,row.tier_rank,row.billing_interval,row.status,row.stripe_customer_id,row.stripe_subscription_id,row.current_period_end,row.cancel_at_period_end,row.scheduled_tier,row.scheduled_at,crypto.randomUUID(),now(),now()]);
  }
  if(paid&&['premier','founder'].includes(tier)){
    // A one-time welcome perk per level: renewals must not queue another one.
    const label=tier==='founder'?'Founding Socialite Welcome Pack & Q&A Access':'Premier Socialite Digital Drop Access';
    const given=await dbGet('SELECT 1 AS ok FROM society_benefit_fulfillments WHERE user_id=? AND society_id=? AND benefit_label=?',[input.userId,input.societyId,label]);
    if(!given) await dbInsert('INSERT INTO society_benefit_fulfillments(society_id,user_id,tier,benefit_label,status,due_at,updated) VALUES(?,?,?,?,?,?,?)',[input.societyId,input.userId,tier,label,'pending',now()+14*86400,now()]);
  }
  if(paid) await sendWelcomeNote(input.userId,input.societyId,rank);
}

function defaultWelcome(title:string){
  return `Welcome to ${title}! Thank you for joining SIR. Society. Your member posts, rooms and benefits are open now, and you can message me here any time.`;
}

/** The level's welcome note, sent once from the creator when someone joins it or moves up to it (Patreon's welcome notes). */
async function sendWelcomeNote(userId:number,societyId:number,rank:number){
  const member=await dbGet<{welcomed_rank:number|null}>('SELECT welcomed_rank FROM society_memberships WHERE user_id=?',[userId]);
  const welcomed=member?.welcomed_rank==null?-1:Number(member.welcomed_rank);
  if(rank<=welcomed) return;
  await dbRun('UPDATE society_memberships SET welcomed_rank=? WHERE user_id=?',[rank,userId]);
  const ownerId=await societyOwnerId(societyId);
  if(ownerId===userId||await isBlocked(ownerId,userId)) return;
  const tierRow=await dbGet<DbRow>('SELECT title,welcome_note FROM society_tiers WHERE society_id=? AND tier_rank=? ORDER BY id LIMIT 1',[societyId,rank]);
  const note=String(tierRow?.welcome_note||'').trim()||defaultWelcome(String(tierRow?.title||SOCIETY_TIER_NAME[tierForRank(rank)]));
  const id=await dbInsert('INSERT INTO direct_messages(sender,recipient,body,created,kind,media,shared_record_id) VALUES(?,?,?,?,?,?,?)',[ownerId,userId,note,now(),'text','',null]);
  await createNotice(userId,ownerId,'message',id);
}

/** A free member from before free membership was removed leaves the Society. A paid member cancels instead. */
export async function leaveSociety(user:UserRow,societyId:number){
  const membership=await membershipFor(user.id,societyId);
  const kind=membershipKind(membership);
  if(kind==='paid') throw new ApiError('Cancel your paid membership instead. It ends at the end of the period you have paid for.',409);
  if(kind==='free') await dbRun("UPDATE society_memberships SET status='inactive',updated=? WHERE user_id=?",[now(),user.id]);
  return {kind:'none' as const};
}

/** Current members as the creator and staff see them: name and level. The id only addresses a message to them. */
export async function listSocietyMemberNames(societyId:number){
  await applyDueMembershipChanges(true);
  const rows=await dbAll<DbRow>('SELECT u.id,u.name,m.tier,m.tier_rank,m.status FROM society_memberships m JOIN users u ON u.id=m.user_id WHERE m.society_id=? AND u.id<>? ORDER BY m.tier_rank DESC,u.name ASC',[societyId,await societyOwnerId(societyId)]);
  return rows.map(r=>({id:Number(r.id),name:String(r.name),kind:membershipKind(r),tierRank:membershipKind(r)==='paid'?Number(r.tier_rank||0):0})).filter(r=>r.kind!=='none');
}

/** Every current and former member, with billing state and what they have paid. For the Platform Administrator only. */
export async function listSocietyMembers(societyId:number){
  await applyDueMembershipChanges(true);
  const ownerId=await societyOwnerId(societyId);
  const rows=await dbAll<DbRow>(`SELECT u.id,u.name,u.handle,u.avatar_url,m.tier,m.tier_rank,m.status,m.billing_interval,m.current_period_end,m.cancel_at_period_end,m.scheduled_tier,m.scheduled_at,m.joined,m.updated,
      (SELECT COALESCE(SUM(i.amount_paid_cents),0) FROM society_invoices i WHERE i.user_id=u.id) AS lifetime_cents
    FROM society_memberships m JOIN users u ON u.id=m.user_id WHERE m.society_id=? AND u.id<>? ORDER BY m.tier_rank DESC,COALESCE(m.joined,m.updated) ASC`,[societyId,ownerId]);
  return rows.map(r=>{
    const kind=membershipKind(r);
    const status=String(r.status);
    const state=kind==='paid'
      ?(status==='past_due'?'declined':Number(r.cancel_at_period_end||0)?'cancelling':r.scheduled_tier?'downgrading':'active')
      :kind==='free'?'free':'former';
    return {
      id:Number(r.id),name:String(r.name),handle:String(r.handle),avatar:String(r.avatar_url||''),
      tierRank:kind==='paid'?Number(r.tier_rank||0):0,kind,state,
      billingInterval:kind==='paid'?String(r.billing_interval||'monthly'):'',
      currentPeriodEnd:kind==='paid'&&r.current_period_end?Number(r.current_period_end):null,
      scheduledRank:r.scheduled_tier?SOCIETY_TIER_RANK[String(r.scheduled_tier) as SocietyTier]||0:null,
      scheduledAt:r.scheduled_at?Number(r.scheduled_at):null,
      joined:Number(r.joined||r.updated||0),lifetimeCents:Number(r.lifetime_cents||0)
    };
  });
}

function cleanBenefits(value:unknown){
  if(!Array.isArray(value)) return null;
  return value.map(v=>String(v).trim()).filter(Boolean).slice(0,12).map(v=>v.slice(0,140));
}

/** Creator edits to a level: name, description, benefits and welcome note. Prices are set in Stripe. */
export async function updateSocietyTier(societyId:number,tierId:number,input:Record<string,unknown>){
  const tier=await dbGet<DbRow>('SELECT id FROM society_tiers WHERE id=? AND society_id=?',[tierId,societyId]);
  if(!tier) throw new ApiError('Level unavailable.',404);
  const title=String(input.title??'').trim(), description=String(input.description??'').trim();
  if(!title||title.length>60) throw new ApiError('A level name of up to 60 characters is required.',400);
  if(description.length>500) throw new ApiError('Description must be 500 characters or fewer.',400);
  const benefits=cleanBenefits(input.benefits); if(!benefits) throw new ApiError('Benefits must be a list.',400);
  const welcome=String(input.welcomeNote??'').trim(); if(welcome.length>2000) throw new ApiError('Welcome note must be 2,000 characters or fewer.',400);
  await dbRun('UPDATE society_tiers SET title=?,description=?,benefits=?,welcome_note=? WHERE id=?',[title,description,JSON.stringify(benefits),welcome||null,tierId]);
  return {updated:true};
}

const PAGE_LINK_LIMIT = 6;

/** Stored social links: only web addresses, at most PAGE_LINK_LIMIT. */
function storedLinks(value: unknown): string[] {
  try {
    const list = JSON.parse(String(value || '[]'));
    return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string' && /^https?:\/\//i.test(item)).slice(0, PAGE_LINK_LIMIT) : [];
  } catch { return []; }
}

function cleanLinks(value: unknown) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new ApiError('Links must be a list.', 400);
  const links: string[] = [];
  for (const raw of value) {
    const text = String(raw ?? '').trim();
    if (!text) continue;
    let url: URL;
    try { url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`); } catch { throw new ApiError(`“${text.slice(0, 60)}” is not a web address.`, 400); }
    if (!['https:', 'http:'].includes(url.protocol) || !url.hostname.includes('.')) throw new ApiError(`“${text.slice(0, 60)}” is not a web address.`, 400);
    const href = url.toString();
    if (href.length > 300) throw new ApiError('Each link must be 300 characters or fewer.', 400);
    if (!links.includes(href)) links.push(href);
  }
  if (links.length > PAGE_LINK_LIMIT) throw new ApiError(`Add up to ${PAGE_LINK_LIMIT} links.`, 400);
  return links;
}

/** Creator edits to the Society front page: name, description, social links, banner and profile image. */
export async function updateSocietyPage(user: UserRow, societyId: number, input: Record<string, unknown>) {
  const society = await dbGet<SocietyRow>('SELECT * FROM creator_societies WHERE id=?', [societyId]);
  if (!society) throw new ApiError('Society unavailable.', 404);
  const name = input.name === undefined ? String(society.name) : String(input.name ?? '').trim();
  if (!name || name.length > 60) throw new ApiError('A page name of up to 60 characters is required.', 400);
  const description = input.description === undefined ? String(society.description) : String(input.description ?? '').trim();
  if (description.length > 1000) throw new ApiError('The description must be 1,000 characters or fewer.', 400);
  const links = input.links === undefined ? storedLinks(society.links) : cleanLinks(input.links);
  // An image is one the editor uploaded; null or '' removes it (the page then falls back to the defaults).
  const image = async (key: 'bannerMediaId' | 'avatarMediaId', current: string | null | undefined) => {
    const value = input[key];
    if (value === undefined) return current ?? null;
    if (value === null || value === '') return null;
    const media = await dbGet<{ mime: string }>('SELECT mime FROM society_media WHERE id=? AND owner=?', [String(value), user.id]);
    if (!media) throw new ApiError('That image upload was not found. Upload it again.', 404);
    if (!/^image\//i.test(String(media.mime))) throw new ApiError('Use an image file (JPG, PNG or WebP).', 400);
    return String(value);
  };
  const banner = await image('bannerMediaId', society.banner_media_id);
  const avatar = await image('avatarMediaId', society.avatar_media_id);
  await dbRun('UPDATE creator_societies SET name=?,description=?,links=?,banner_media_id=?,avatar_media_id=? WHERE id=?', [name, description, JSON.stringify(links), banner, avatar, societyId]);
  return { updated: true };
}

/** The front page's banner or profile image, for anyone (the page is public). */
export async function societyPageImage(societyId: number, which: 'banner' | 'avatar') {
  const column = which === 'banner' ? 'banner_media_id' : 'avatar_media_id';
  const row = await dbGet<DbRow>(`SELECT m.mime,m.bytes,m.data FROM creator_societies s JOIN society_media m ON m.id=s.${column} WHERE s.id=?`, [societyId]);
  if (!row) throw new ApiError('No image has been set.', 404);
  return { mime: String(row.mime), bytes: Number(row.bytes), data: row.data as Uint8Array };
}

/** Creator edits to a collection: name, description, level and one-time price. */
export async function updateSocietyCollection(societyId:number,collectionId:number,input:Record<string,unknown>){
  const existing=await dbGet('SELECT 1 AS ok FROM society_collections WHERE id=? AND society_id=?',[collectionId,societyId]);
  if(!existing) throw new ApiError('Collection unavailable.',404);
  const title=String(input.title||'').trim(), description=String(input.description||'').trim();
  if(!title||title.length>120||description.length>500) throw new ApiError('Collection title (up to 120 characters) and description (up to 500) are required.',400);
  const minTierRank=Math.max(0,Math.min(3,Math.trunc(Number(input.minTierRank||0))));
  const price=input.oneTimePriceCents==null||input.oneTimePriceCents===''?null:Number(input.oneTimePriceCents);
  if(price!=null&&(!Number.isInteger(price)||price<100||price>100_000)) throw new ApiError('One-time price must be between $1 and $1,000.',400);
  await dbRun('UPDATE society_collections SET title=?,description=?,min_tier_rank=?,one_time_price_cents=? WHERE id=?',[title,description,minTierRank,price,collectionId]);
  return {updated:true};
}

/** Deleting a collection keeps its posts; they leave the collection. One that members bought cannot be deleted. */
export async function deleteSocietyCollection(societyId:number,collectionId:number){
  const existing=await dbGet('SELECT 1 AS ok FROM society_collections WHERE id=? AND society_id=?',[collectionId,societyId]);
  if(!existing) throw new ApiError('Collection unavailable.',404);
  if(await dbGet('SELECT 1 AS ok FROM society_unlocks WHERE collection_id=? LIMIT 1',[collectionId])) throw new ApiError('Members have bought this collection, so it stays. Edit it instead.',409);
  await dbRun('UPDATE society_posts SET collection_id=NULL WHERE collection_id=?',[collectionId]);
  await dbRun('DELETE FROM society_collections WHERE id=?',[collectionId]);
  return {deleted:true};
}

export async function grantUnlock(input:{userId:number;societyId:number;targetKey:string;paymentIntentId?:string|null}){
  const [kind,idRaw]=input.targetKey.split(':'); const id=Number(idRaw); if(!['post','collection'].includes(kind)||!Number.isSafeInteger(id)||id<1) throw new ApiError('Invalid unlock target.',400);
  await dbRun('INSERT INTO society_unlocks(user_id,society_id,target_key,post_id,collection_id,stripe_payment_intent_id,created) VALUES(?,?,?,?,?,?,?) ON CONFLICT(user_id,target_key) DO NOTHING',[input.userId,input.societyId,input.targetKey,kind==='post'?id:null,kind==='collection'?id:null,input.paymentIntentId||null,now()]);
}

export async function rssMembership(token:string){
  await ensureSocietySchema();
  await applyDueMembershipChanges();
  // The feed address is the only key a podcast app sends, so a suspended account is refused here, and so is a cancelled
  // membership whose paid period is over but which the once-a-minute update above has not ended yet.
  const membership=await dbGet<DbRow>(`SELECT m.*,u.id AS user_id FROM society_memberships m JOIN users u ON u.id=m.user_id WHERE m.rss_token=? AND m.status IN ${PAID_STATUS_SQL} AND m.tier_rank>=1
    AND NOT (m.cancel_at_period_end=1 AND COALESCE(m.current_period_end,0)>0 AND m.current_period_end<=?) AND NOT ${suspendedAccount('m.user_id')} AND NOT ${underageAccount('m.user_id')}`,[token,now()]);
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
