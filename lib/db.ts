import { DatabaseSync } from 'node:sqlite';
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
`;

// Neon’s Vercel integration prefixes generated variables with the connection
// name. Prefer the conventional name, then accept its generated aliases.
const databaseUrl = process.env.DATABASE_URL || process.env.DATABASE_URL_DATABASE_URL || process.env.DATABASE_URL_POSTGRES_URL || process.env.POSTGRES_URL;
const usingPostgres = Boolean(databaseUrl);
let sqlite: DatabaseSync | null = null;
let pg: ReturnType<typeof postgres> | null = null;
let schemaReady = false;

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
    pg = postgres(databaseUrl, { max: 3, idle_timeout: 20 });
  }
  return pg;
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
    const rows = await getPostgres().unsafe<T[]>(toPostgres(statement), params as any);
    return rows[0] ?? null;
  }
  const row = (getSqlite().prepare(statement) as any).get(...params) as T | undefined;
  return row ?? null;
}

export async function dbAll<T extends DbRow = DbRow>(statement: string, params: unknown[] = []) {
  if (usingPostgres) return getPostgres().unsafe<T[]>(toPostgres(statement), params as any);
  return (getSqlite().prepare(statement) as any).all(...params) as T[];
}

export async function dbRun(statement: string, params: unknown[] = []) {
  if (usingPostgres) return getPostgres().unsafe(toPostgres(statement), params as any);
  return (getSqlite().prepare(statement) as any).run(...params);
}

export async function dbHealth() {
  await dbGet('SELECT 1 AS ok');
  return true;
}
