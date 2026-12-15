import { DatabaseSync } from 'node:sqlite';
import { AsyncLocalStorage } from 'node:async_hooks';
import postgres from 'postgres';
import path from 'node:path';
import fs from 'node:fs';

export type DbRow = Record<string, unknown>;

export class DatabaseUnavailableError extends Error {
  constructor(message = 'Production database is not configured.') {
    super(message);
    this.name = 'DatabaseUnavailableError';
  }
}

const sqliteSchema = `
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  handle TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  password TEXT NOT NULL,
  created INTEGER NOT NULL,
  admin INTEGER NOT NULL DEFAULT 0,
  bio TEXT NOT NULL DEFAULT '',
  interests TEXT NOT NULL DEFAULT '',
  alerts INTEGER NOT NULL DEFAULT 0,
  website_url TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '',
  interests_json TEXT NOT NULL DEFAULT '[]',
  onboarding_completed INTEGER NOT NULL DEFAULT 0,
  role TEXT NOT NULL DEFAULT 'member'
);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS channels(id INTEGER PRIMARY KEY,owner INTEGER UNIQUE REFERENCES users(id),name TEXT NOT NULL,handle TEXT UNIQUE NOT NULL,bio TEXT NOT NULL,category TEXT NOT NULL,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS brands(owner INTEGER PRIMARY KEY REFERENCES users(id),name TEXT NOT NULL,description TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS follows(follower_id INTEGER REFERENCES users(id) ON DELETE CASCADE,following_id INTEGER REFERENCES users(id) ON DELETE CASCADE,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(follower_id,following_id));
CREATE TABLE IF NOT EXISTS channel_follows(user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,channel_id INTEGER REFERENCES channels(id) ON DELETE CASCADE,PRIMARY KEY(user_id,channel_id));
CREATE TABLE IF NOT EXISTS records(id INTEGER PRIMARY KEY,kind TEXT NOT NULL,owner INTEGER NOT NULL REFERENCES users(id),channel_id INTEGER REFERENCES channels(id),title TEXT NOT NULL,body TEXT NOT NULL,extra TEXT NOT NULL DEFAULT '{}',visibility TEXT NOT NULL DEFAULT 'public',state TEXT NOT NULL DEFAULT 'published',created INTEGER NOT NULL,updated INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS records_kind ON records(kind,state,created DESC);
CREATE TABLE IF NOT EXISTS comments(id INTEGER PRIMARY KEY,record_id INTEGER REFERENCES records(id) ON DELETE CASCADE,owner INTEGER REFERENCES users(id),body TEXT NOT NULL,created INTEGER NOT NULL,hidden INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS actions(user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,record_id INTEGER REFERENCES records(id) ON DELETE CASCADE,kind TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(user_id,record_id,kind));
CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY,reporter INTEGER REFERENCES users(id),record_id INTEGER REFERENCES records(id),reason TEXT NOT NULL,created INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'open');
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,actor INTEGER,action TEXT,object_id INTEGER,created INTEGER);
CREATE TABLE IF NOT EXISTS blocks(user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,blocked_id INTEGER REFERENCES users(id) ON DELETE CASCADE,PRIMARY KEY(user_id,blocked_id));
CREATE TABLE IF NOT EXISTS entitlements(user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,tier_id INTEGER REFERENCES records(id) ON DELETE CASCADE,expires INTEGER NOT NULL,PRIMARY KEY(user_id,tier_id));
CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY,user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,amount INTEGER NOT NULL,reference TEXT UNIQUE NOT NULL,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS network_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS launch_rsvps(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS social_details(record_id INTEGER PRIMARY KEY REFERENCES records(id),format TEXT NOT NULL DEFAULT 'text',media TEXT NOT NULL DEFAULT '',source TEXT NOT NULL DEFAULT '',options TEXT NOT NULL DEFAULT '[]',expires INTEGER NOT NULL DEFAULT 0,circle_id INTEGER);
CREATE TABLE IF NOT EXISTS social_media(id TEXT PRIMARY KEY,owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,mime TEXT NOT NULL,bytes INTEGER NOT NULL,data BLOB NOT NULL,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS social_circles(id INTEGER PRIMARY KEY,owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,description TEXT NOT NULL,visibility TEXT NOT NULL DEFAULT 'public',created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS social_circle_members(circle_id INTEGER NOT NULL REFERENCES social_circles(id) ON DELETE CASCADE,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,role TEXT NOT NULL DEFAULT 'member',created INTEGER NOT NULL,PRIMARY KEY(circle_id,user_id));
CREATE TABLE IF NOT EXISTS social_votes(record_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,choice INTEGER NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(record_id,user_id));
CREATE TABLE IF NOT EXISTS message_preferences(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,mode TEXT NOT NULL DEFAULT 'off');
CREATE TABLE IF NOT EXISTS social_story_views(story_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,created INTEGER NOT NULL,PRIMARY KEY(story_id,user_id));
CREATE TABLE IF NOT EXISTS social_schedule(record_id INTEGER PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE,due INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending',created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS social_follow_requests(id INTEGER PRIMARY KEY,requester INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,target INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,created INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending',UNIQUE(requester,target));
CREATE TABLE IF NOT EXISTS direct_messages(id INTEGER PRIMARY KEY,sender INTEGER NOT NULL REFERENCES users(id),recipient INTEGER NOT NULL REFERENCES users(id),body TEXT NOT NULL,created INTEGER NOT NULL,read_at INTEGER,removed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS message_reports(id INTEGER PRIMARY KEY,message_id INTEGER NOT NULL REFERENCES direct_messages(id) ON DELETE CASCADE,reporter INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,reason TEXT NOT NULL,created INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'open',UNIQUE(message_id,reporter));
CREATE TABLE IF NOT EXISTS social_notices(id INTEGER PRIMARY KEY,recipient INTEGER NOT NULL REFERENCES users(id),actor INTEGER NOT NULL REFERENCES users(id),kind TEXT NOT NULL,object_id INTEGER NOT NULL,created INTEGER NOT NULL,read_at INTEGER);
CREATE TABLE IF NOT EXISTS social_highlights(id INTEGER PRIMARY KEY,owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,title TEXT NOT NULL,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS social_highlight_items(highlight_id INTEGER NOT NULL REFERENCES social_highlights(id) ON DELETE CASCADE,story_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,position INTEGER NOT NULL,PRIMARY KEY(highlight_id,story_id));
CREATE TABLE IF NOT EXISTS live_stream_state(id TEXT PRIMARY KEY,is_live INTEGER NOT NULL DEFAULT 0,current_state TEXT NOT NULL DEFAULT 'offline',imminent_live_started_at TEXT,playback_url TEXT,active_source TEXT NOT NULL DEFAULT 'offline',primary_playback_url TEXT,backup_playback_url TEXT,primary_rtmp_ingest_url TEXT,backup_rtmp_ingest_url TEXT,camera_preview_hls_url TEXT,publish_mode TEXT NOT NULL DEFAULT 'none',publish_status TEXT NOT NULL DEFAULT 'offline',playback_status TEXT NOT NULL DEFAULT 'unconfigured',publish_error_message TEXT,playback_error_message TEXT,publisher_session_id TEXT,publisher_channel TEXT,publisher_session_expires_at INTEGER,concert_title TEXT NOT NULL DEFAULT 'SIR. NETWORK Live',headliner_name TEXT NOT NULL DEFAULT 'SIR. NETWORK',ticket_capacity_limit INTEGER NOT NULL DEFAULT 500,gates_locked INTEGER NOT NULL DEFAULT 0,audio_master_presets TEXT NOT NULL DEFAULT '{}',updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_by TEXT);
CREATE TABLE IF NOT EXISTS sir_live_chat_messages(id INTEGER PRIMARY KEY,user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,body TEXT NOT NULL,created INTEGER NOT NULL,hidden INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS live_camera_signals(id TEXT PRIMARY KEY,channel TEXT NOT NULL,sender_id TEXT NOT NULL,target_id TEXT,payload TEXT NOT NULL,created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS live_camera_signals_channel_created ON live_camera_signals(channel,created);
CREATE TABLE IF NOT EXISTS event_countdown_config(id TEXT PRIMARY KEY,headline TEXT NOT NULL,eyebrow TEXT NOT NULL,subtitle TEXT NOT NULL,start_time TEXT NOT NULL,end_time TEXT NOT NULL,schedule_timezone TEXT NOT NULL DEFAULT 'America/Chicago',status_label TEXT NOT NULL,cta_label_waiting TEXT NOT NULL,cta_label_live TEXT NOT NULL,helper_text TEXT NOT NULL,outro_headline TEXT NOT NULL DEFAULT 'THANK YOU FOR JOINING',outro_subtitle TEXT NOT NULL DEFAULT 'STAY CONNECTED FOR THE NEXT GATHERING.',outro_status_label TEXT NOT NULL DEFAULT 'EVENT COMPLETE',hero_background_url TEXT NOT NULL DEFAULT '',countdown_frame_url TEXT NOT NULL DEFAULT '',waiting_pill_url TEXT NOT NULL DEFAULT '',button_frame_url TEXT NOT NULL DEFAULT '',is_active INTEGER NOT NULL DEFAULT 1,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_by TEXT);
CREATE TABLE IF NOT EXISTS owner_graphics_presets(id TEXT PRIMARY KEY,type TEXT NOT NULL,content_primary TEXT NOT NULL,content_secondary TEXT, is_active_on_stream INTEGER NOT NULL DEFAULT 0,duration_seconds INTEGER NOT NULL DEFAULT 15,expires_at TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_by TEXT);
CREATE TABLE IF NOT EXISTS owner_graphics_global_theme(id TEXT PRIMARY KEY,corner_radius_px INTEGER NOT NULL DEFAULT 8,padding_px INTEGER NOT NULL DEFAULT 24,background_opacity_percent INTEGER NOT NULL DEFAULT 80,placement_anchor TEXT NOT NULL DEFAULT 'BOTTOM_LEFT',custom_logo_url TEXT,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_by TEXT);
`;

const postgresSchema = `
CREATE TABLE IF NOT EXISTS users(id BIGSERIAL PRIMARY KEY,email TEXT UNIQUE NOT NULL,handle TEXT UNIQUE NOT NULL,name TEXT NOT NULL,password TEXT NOT NULL,created BIGINT NOT NULL,admin BOOLEAN NOT NULL DEFAULT FALSE,bio TEXT NOT NULL DEFAULT '',interests TEXT NOT NULL DEFAULT '',alerts BOOLEAN NOT NULL DEFAULT FALSE,website_url TEXT NOT NULL DEFAULT '',avatar_url TEXT NOT NULL DEFAULT '',interests_json JSONB NOT NULL DEFAULT '[]'::jsonb,onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE,role TEXT NOT NULL DEFAULT 'member');
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS channels(id BIGSERIAL PRIMARY KEY,owner BIGINT UNIQUE REFERENCES users(id),name TEXT NOT NULL,handle TEXT UNIQUE NOT NULL,bio TEXT NOT NULL,category TEXT NOT NULL,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS brands(owner BIGINT PRIMARY KEY REFERENCES users(id),name TEXT NOT NULL,description TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS follows(follower_id BIGINT REFERENCES users(id) ON DELETE CASCADE,following_id BIGINT REFERENCES users(id) ON DELETE CASCADE,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(follower_id,following_id));
CREATE TABLE IF NOT EXISTS channel_follows(user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,channel_id BIGINT REFERENCES channels(id) ON DELETE CASCADE,PRIMARY KEY(user_id,channel_id));
CREATE TABLE IF NOT EXISTS records(id BIGSERIAL PRIMARY KEY,kind TEXT NOT NULL,owner BIGINT NOT NULL REFERENCES users(id),channel_id BIGINT REFERENCES channels(id),title TEXT NOT NULL,body TEXT NOT NULL,extra JSONB NOT NULL DEFAULT '{}'::jsonb,visibility TEXT NOT NULL DEFAULT 'public',state TEXT NOT NULL DEFAULT 'published',created BIGINT NOT NULL,updated BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS records_kind ON records(kind,state,created DESC);
CREATE TABLE IF NOT EXISTS comments(id BIGSERIAL PRIMARY KEY,record_id BIGINT REFERENCES records(id) ON DELETE CASCADE,owner BIGINT REFERENCES users(id),body TEXT NOT NULL,created BIGINT NOT NULL,hidden BOOLEAN NOT NULL DEFAULT FALSE);
CREATE TABLE IF NOT EXISTS actions(user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,record_id BIGINT REFERENCES records(id) ON DELETE CASCADE,kind TEXT NOT NULL,created BIGINT NOT NULL,PRIMARY KEY(user_id,record_id,kind));
CREATE TABLE IF NOT EXISTS reports(id BIGSERIAL PRIMARY KEY,reporter BIGINT REFERENCES users(id),record_id BIGINT REFERENCES records(id),reason TEXT NOT NULL,created BIGINT NOT NULL,status TEXT NOT NULL DEFAULT 'open');
CREATE TABLE IF NOT EXISTS audit(id BIGSERIAL PRIMARY KEY,actor BIGINT,action TEXT,object_id BIGINT,created BIGINT);
CREATE TABLE IF NOT EXISTS blocks(user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,blocked_id BIGINT REFERENCES users(id) ON DELETE CASCADE,PRIMARY KEY(user_id,blocked_id));
CREATE TABLE IF NOT EXISTS entitlements(user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,tier_id BIGINT REFERENCES records(id) ON DELETE CASCADE,expires BIGINT NOT NULL,PRIMARY KEY(user_id,tier_id));
CREATE TABLE IF NOT EXISTS ledger(id BIGSERIAL PRIMARY KEY,user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,amount INTEGER NOT NULL,reference TEXT UNIQUE NOT NULL,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS network_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS launch_rsvps(user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS social_details(record_id BIGINT PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE,format TEXT NOT NULL DEFAULT 'text',media TEXT NOT NULL DEFAULT '',source TEXT NOT NULL DEFAULT '',options JSONB NOT NULL DEFAULT '[]'::jsonb,circle_id BIGINT,expires BIGINT NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS social_media(id TEXT PRIMARY KEY,owner BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,mime TEXT NOT NULL,bytes INTEGER NOT NULL,data BYTEA NOT NULL,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS social_circles(id BIGSERIAL PRIMARY KEY,owner BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,description TEXT NOT NULL,visibility TEXT NOT NULL DEFAULT 'public',created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS social_circle_members(circle_id BIGINT NOT NULL REFERENCES social_circles(id) ON DELETE CASCADE,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,role TEXT NOT NULL DEFAULT 'member',created BIGINT NOT NULL,PRIMARY KEY(circle_id,user_id));
CREATE TABLE IF NOT EXISTS social_votes(record_id BIGINT NOT NULL REFERENCES records(id) ON DELETE CASCADE,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,choice INTEGER NOT NULL,created BIGINT NOT NULL,PRIMARY KEY(record_id,user_id));
CREATE TABLE IF NOT EXISTS message_preferences(user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,mode TEXT NOT NULL DEFAULT 'off');
CREATE TABLE IF NOT EXISTS social_story_views(story_id BIGINT NOT NULL REFERENCES records(id) ON DELETE CASCADE,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,created BIGINT NOT NULL,PRIMARY KEY(story_id,user_id));
CREATE TABLE IF NOT EXISTS social_schedule(record_id BIGINT PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE,due BIGINT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS social_follow_requests(id BIGSERIAL PRIMARY KEY,requester BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,target BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,created BIGINT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',UNIQUE(requester,target));
CREATE TABLE IF NOT EXISTS direct_messages(id BIGSERIAL PRIMARY KEY,sender BIGINT NOT NULL REFERENCES users(id),recipient BIGINT NOT NULL REFERENCES users(id),body TEXT NOT NULL,created BIGINT NOT NULL,read_at BIGINT,removed BOOLEAN NOT NULL DEFAULT FALSE);
CREATE TABLE IF NOT EXISTS message_reports(id BIGSERIAL PRIMARY KEY,message_id BIGINT NOT NULL REFERENCES direct_messages(id),reporter BIGINT NOT NULL REFERENCES users(id),reason TEXT NOT NULL,created BIGINT NOT NULL,status TEXT NOT NULL DEFAULT 'open',UNIQUE(message_id,reporter));
CREATE TABLE IF NOT EXISTS social_notices(id BIGSERIAL PRIMARY KEY,recipient BIGINT NOT NULL REFERENCES users(id),actor BIGINT NOT NULL REFERENCES users(id),kind TEXT NOT NULL,object_id BIGINT NOT NULL,created BIGINT NOT NULL,read_at BIGINT);
CREATE TABLE IF NOT EXISTS social_highlights(id BIGSERIAL PRIMARY KEY,owner BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,title TEXT NOT NULL,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS social_highlight_items(highlight_id BIGINT NOT NULL REFERENCES social_highlights(id) ON DELETE CASCADE,story_id BIGINT NOT NULL REFERENCES records(id) ON DELETE CASCADE,position INTEGER NOT NULL,PRIMARY KEY(highlight_id,story_id));
CREATE TABLE IF NOT EXISTS live_stream_state(id TEXT PRIMARY KEY,is_live BOOLEAN NOT NULL DEFAULT FALSE,current_state TEXT NOT NULL DEFAULT 'offline',imminent_live_started_at TIMESTAMPTZ,playback_url TEXT,active_source TEXT NOT NULL DEFAULT 'offline',primary_playback_url TEXT,backup_playback_url TEXT,primary_rtmp_ingest_url TEXT,backup_rtmp_ingest_url TEXT,camera_preview_hls_url TEXT,publish_mode TEXT NOT NULL DEFAULT 'none',publish_status TEXT NOT NULL DEFAULT 'offline',playback_status TEXT NOT NULL DEFAULT 'unconfigured',publish_error_message TEXT,playback_error_message TEXT,publisher_session_id TEXT,publisher_channel TEXT,publisher_session_expires_at BIGINT,concert_title TEXT NOT NULL DEFAULT 'SIR. NETWORK Live',headliner_name TEXT NOT NULL DEFAULT 'SIR. NETWORK',ticket_capacity_limit INTEGER NOT NULL DEFAULT 500,gates_locked BOOLEAN NOT NULL DEFAULT FALSE,audio_master_presets JSONB NOT NULL DEFAULT '{}'::jsonb,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_by TEXT);
CREATE TABLE IF NOT EXISTS sir_live_chat_messages(id BIGSERIAL PRIMARY KEY,user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,body TEXT NOT NULL,created BIGINT NOT NULL,hidden BOOLEAN NOT NULL DEFAULT FALSE);
CREATE TABLE IF NOT EXISTS live_camera_signals(id TEXT PRIMARY KEY,channel TEXT NOT NULL,sender_id TEXT NOT NULL,target_id TEXT,payload JSONB NOT NULL,created BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS live_camera_signals_channel_created ON live_camera_signals(channel,created);
CREATE TABLE IF NOT EXISTS event_countdown_config(id TEXT PRIMARY KEY,headline TEXT NOT NULL,eyebrow TEXT NOT NULL,subtitle TEXT NOT NULL,start_time TIMESTAMPTZ NOT NULL,end_time TIMESTAMPTZ NOT NULL,schedule_timezone TEXT NOT NULL DEFAULT 'America/Chicago',status_label TEXT NOT NULL,cta_label_waiting TEXT NOT NULL,cta_label_live TEXT NOT NULL,helper_text TEXT NOT NULL,outro_headline TEXT NOT NULL DEFAULT 'THANK YOU FOR JOINING',outro_subtitle TEXT NOT NULL DEFAULT 'STAY CONNECTED FOR THE NEXT GATHERING.',outro_status_label TEXT NOT NULL DEFAULT 'EVENT COMPLETE',hero_background_url TEXT NOT NULL DEFAULT '',countdown_frame_url TEXT NOT NULL DEFAULT '',waiting_pill_url TEXT NOT NULL DEFAULT '',button_frame_url TEXT NOT NULL DEFAULT '',is_active BOOLEAN NOT NULL DEFAULT TRUE,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_by TEXT);
CREATE TABLE IF NOT EXISTS owner_graphics_presets(id TEXT PRIMARY KEY,type TEXT NOT NULL,content_primary TEXT NOT NULL,content_secondary TEXT,is_active_on_stream BOOLEAN NOT NULL DEFAULT FALSE,duration_seconds INTEGER NOT NULL DEFAULT 15,expires_at TIMESTAMPTZ,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_by TEXT);
CREATE TABLE IF NOT EXISTS owner_graphics_global_theme(id TEXT PRIMARY KEY,corner_radius_px INTEGER NOT NULL DEFAULT 8,padding_px INTEGER NOT NULL DEFAULT 24,background_opacity_percent INTEGER NOT NULL DEFAULT 80,placement_anchor TEXT NOT NULL DEFAULT 'BOTTOM_LEFT',custom_logo_url TEXT,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_by TEXT);
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_private BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE social_circles ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'public';
ALTER TABLE social_circle_members ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'member';
ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'text';
ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS media TEXT NOT NULL DEFAULT '';
ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS shared_record_id BIGINT;
`;

// Neon’s Vercel integration prefixes generated variables with the connection
// name. Prefer the conventional name, then accept its generated aliases.
const databaseUrl = process.env.DATABASE_URL || process.env.DATABASE_URL_DATABASE_URL || process.env.DATABASE_URL_POSTGRES_URL || process.env.POSTGRES_URL;
const usingPostgres = Boolean(databaseUrl);
let sqlite: DatabaseSync | null = null;
let pg: ReturnType<typeof postgres> | null = null;
let schemaReady = false;

function ensureSqliteSocialColumns() {
  const database = getSqlite();
  for (const statement of [
    'ALTER TABLE users ADD COLUMN is_private INTEGER NOT NULL DEFAULT 0',
    "ALTER TABLE social_circles ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public'",
    "ALTER TABLE social_circle_members ADD COLUMN role TEXT NOT NULL DEFAULT 'member'",
    "ALTER TABLE direct_messages ADD COLUMN kind TEXT NOT NULL DEFAULT 'text'",
    "ALTER TABLE direct_messages ADD COLUMN media TEXT NOT NULL DEFAULT ''",
    'ALTER TABLE direct_messages ADD COLUMN shared_record_id INTEGER'
  ]) {
    try { database.exec(statement); } catch { /* Column already exists. */ }
  }
}

type SqlExecutor = {
  unsafe<T extends unknown[] = unknown[]>(statement: string, params?: unknown[]): Promise<T>;
};

type TransactionContext = SqlExecutor | 'sqlite';
const transactionContext = new AsyncLocalStorage<TransactionContext>();
let sqliteTransactionTail: Promise<void> = Promise.resolve();

function ensureAvailable() {
  if (usingPostgres) return;
  if (process.env.VERCEL === '1') {
    throw new DatabaseUnavailableError('Production database is not configured. Set DATABASE_URL before enabling account data.');
  }
}

function getSqlite() {
  ensureAvailable();
  if (!sqlite) {
    const dbPath = process.env.SIR_DB || path.join(process.cwd(), 'data', 'sir.sqlite3');
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    sqlite = new DatabaseSync(dbPath);
    sqlite.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 10000;');
    sqlite.exec(sqliteSchema);
  }
  return sqlite;
}

function getPostgres() {
  if (!pg) {
    if (!databaseUrl) throw new DatabaseUnavailableError();
    pg = postgres(databaseUrl, {
      max: 3,
      idle_timeout: 20,
      types: {
        // Routes pass JSON.stringify(...) for JSON/JSONB columns, matching SQLite TEXT. The default
        // serializer would stringify again and store a JSONB string scalar instead of an object.
        json: { to: 114, from: [114, 3802], serialize: (value: unknown) => typeof value === 'string' ? value : JSON.stringify(value), parse: (value: string) => JSON.parse(value) },
        // BIGINT ids, counts and epoch seconds come back as numbers, as they do from SQLite.
        bigint: { to: 20, from: [20], serialize: (value: unknown) => String(value), parse: (value: string) => Number(value) }
      }
    });
  }
  return pg;
}

function postgresExecutor(): SqlExecutor {
  return transactionContext.getStore() && transactionContext.getStore() !== 'sqlite'
    ? transactionContext.getStore() as SqlExecutor
    : getPostgres();
}

function toPostgres(statement: string) {
  let index = 0;
  return statement.replace(/\?/g, () => `$${++index}`);
}

export async function ensureDatabaseSchema() {
  if (schemaReady) return;
  if (usingPostgres) {
    await getPostgres().unsafe(postgresSchema);
  } else {
    getSqlite();
    ensureSqliteSocialColumns();
  }
  schemaReady = true;
}

export function databaseMode() {
  return usingPostgres ? 'postgres' : process.env.VERCEL === '1' ? 'unconfigured' : 'sqlite';
}

export function hasConfiguredProductionDatabase() {
  return usingPostgres;
}

export async function dbGet<T extends DbRow = DbRow>(statement: string, params: unknown[] = []) {
  if (usingPostgres) {
    const rows = await postgresExecutor().unsafe<T[]>(toPostgres(statement), params);
    return rows[0] ?? null;
  }
  const row = (getSqlite().prepare(statement) as any).get(...params) as T | undefined;
  return row ?? null;
}

export async function dbAll<T extends DbRow = DbRow>(statement: string, params: unknown[] = []) {
  if (usingPostgres) return postgresExecutor().unsafe<T[]>(toPostgres(statement), params);
  return (getSqlite().prepare(statement) as any).all(...params) as T[];
}

export async function dbRun(statement: string, params: unknown[] = []) {
  if (usingPostgres) return postgresExecutor().unsafe(toPostgres(statement), params);
  return (getSqlite().prepare(statement) as any).run(...params);
}

/**
 * Insert a row and return the identifier generated by that same insert.
 * This deliberately avoids a follow-up "latest row" query, which is racy
 * when two requests from the same owner are created concurrently.
 */
export async function dbInsert(statement: string, params: unknown[] = []) {
  if (usingPostgres) {
    const rows = await postgresExecutor().unsafe<{ id: number }[]>(`${toPostgres(statement)} RETURNING id`, params);
    const id = Number(rows[0]?.id || 0);
    if (!id) throw new Error('Insert did not return an id.');
    return id;
  }
  const result = (getSqlite().prepare(statement) as any).run(...params) as { lastInsertRowid?: number | bigint };
  const id = Number(result.lastInsertRowid || 0);
  if (!id) throw new Error('Insert did not return an id.');
  return id;
}

async function withSqliteTransaction<T>(fn: () => Promise<T>) {
  let release!: () => void;
  const previous = sqliteTransactionTail;
  sqliteTransactionTail = new Promise<void>(resolve => { release = resolve; });
  await previous;
  const database = getSqlite();
  database.exec('BEGIN');
  try {
    const result = await transactionContext.run('sqlite', fn);
    database.exec('COMMIT');
    return result;
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* preserve the original failure */ }
    throw error;
  } finally {
    release();
  }
}

/** Run a group of state changes atomically on either supported database. */
export async function dbTransaction<T>(fn: () => Promise<T>): Promise<T> {
  if (transactionContext.getStore()) return fn();
  for (let attempt = 0; ; attempt += 1) {
    try {
      if (!usingPostgres) return await withSqliteTransaction(fn);
      return await getPostgres().begin(async tx => transactionContext.run(tx as unknown as SqlExecutor, fn)) as T;
    } catch (error) {
      // Retry only an aborted transaction caused by serialization/deadlock;
      // callers still receive all other failures unchanged.
      if (attempt >= 2 || !isRetryableTransactionError(error)) throw error;
      await new Promise(resolve => setTimeout(resolve, 25 * (attempt + 1)));
    }
  }
}

function isRetryableTransactionError(error: unknown) {
  const code = String((error as { code?: unknown })?.code || '');
  return code === '40001' || code === '40P01' || code === 'SQLITE_BUSY' || code === 'SQLITE_LOCKED';
}

export async function dbHealth() {
  await dbGet('SELECT 1 AS ok');
  return true;
}
