import crypto from 'node:crypto';
import { dbGet, dbRun, ensureDatabaseSchema, type DbRow } from './db';

export type UserRow = DbRow & {
  id: number;
  email: string;
  handle: string;
  name: string;
  password: string;
  created: number;
  admin: boolean | number;
  bio: string;
  interests: string;
  alerts: boolean | number;
  website_url: string;
  avatar_url: string;
  interests_json: string | string[];
  onboarding_completed: boolean | number;
  role: string;
  is_private?: boolean | number;
};

export const SESSION_COOKIE = 'sir_session';
export const SESSION_MAX_AGE = 60 * 60 * 24 * 7;
const LOCAL_TEST_USER_EMAIL = 'local-test-admin@sir.local';
const LOCAL_TEST_USER_HANDLE = 'local_test_admin';
export const RESERVED_HANDLES = new Set(['post', 'profile', 'creator']);

export function isReservedHandle(handle: string) {
  return RESERVED_HANDLES.has(String(handle || '').trim().replace(/^@/, '').toLowerCase());
}

export function now() {
  return Math.floor(Date.now() / 1000);
}

export function hashSession(token: string) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function hashPassword(password: string, salt = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(password, Buffer.from(salt, 'hex'), 64, { N: 16_384, r: 8, p: 1 });
  return `${salt}:${derived.toString('hex')}`;
}

export function verifyPassword(password: string, stored: string) {
  const [salt, expectedHex] = String(stored || '').split(':');
  if (!salt || !expectedHex || !/^[a-f0-9]{32}$/.test(salt) || !/^[a-f0-9]+$/.test(expectedHex)) return false;
  const actual = crypto.scryptSync(password, Buffer.from(salt, 'hex'), expectedHex.length / 2, { N: 16_384, r: 8, p: 1 });
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function parseCookies(header: string | null) {
  const cookies = new Map<string, string>();
  for (const item of String(header || '').split(';')) {
    const index = item.indexOf('=');
    if (index < 0) continue;
    cookies.set(item.slice(0, index).trim(), decodeURIComponent(item.slice(index + 1).trim()));
  }
  return cookies;
}

export function requestSessionToken(request: Request) {
  return parseCookies(request.headers.get('cookie')).get(SESSION_COOKIE) || '';
}

function localAuthBypassEnabled(request: Request) {
  const configured = String(process.env.DEV_AUTH_BYPASS || process.env.SIR_LOCAL_AUTH_BYPASS || '').toLowerCase();
  if (!['1', 'true'].includes(configured)) return false;
  const host = String(request.headers.get('x-forwarded-host') || request.headers.get('host') || '').split(',')[0].trim().split(':')[0].toLowerCase();
  const localHosts = ['localhost', '127.0.0.1', '::1', 'sir-network.internal'];
  if (process.env.VERCEL !== '1') return localHosts.includes(host);
  if (!['1', 'true'].includes(String(process.env.DEV_AUTH_BYPASS || '').toLowerCase())) return false;
  try {
    return new URL(String(process.env.SIR_ORIGIN || '')).hostname.toLowerCase() === host;
  } catch {
    return false;
  }
}

async function localTestUser() {
  const existing = await dbGet<UserRow>('SELECT * FROM users WHERE email=?', [LOCAL_TEST_USER_EMAIL]);
  if (existing) {
    await dbRun('UPDATE users SET admin=TRUE,role=?,onboarding_completed=TRUE WHERE id=?', ['owner', existing.id]);
    return { ...existing, admin: 1, role: 'owner', onboarding_completed: 1 };
  }
  await dbRun('INSERT INTO users(email,handle,name,password,created,admin,onboarding_completed,role) VALUES(?,?,?,?,?,TRUE,TRUE,?)', [
    LOCAL_TEST_USER_EMAIL,
    LOCAL_TEST_USER_HANDLE,
    'Local Test Admin',
    hashPassword(crypto.randomBytes(32).toString('base64url')),
    now(),
    'owner'
  ]);
  const created = await dbGet<UserRow>('SELECT * FROM users WHERE email=?', [LOCAL_TEST_USER_EMAIL]);
  if (!created) throw new Error('Local test user could not be created.');
  return created;
}

export async function currentUser(request: Request) {
  await ensureDatabaseSchema();
  const token = requestSessionToken(request);
  const user = token ? await dbGet<UserRow>(
    'SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?',
    [hashSession(token), now()]
  ) : null;
  if (user) return user;
  return localAuthBypassEnabled(request) ? localTestUser() : null;
}

export function userOutput(user: UserRow | null) {
  if (!user) return null;
  return {
    id: user.id,
    handle: user.handle,
    name: user.name,
    email: user.email,
    admin: Boolean(user.admin),
    bio: user.bio || '',
    interests: user.interests || '',
    alerts: Boolean(user.alerts),
    website_url: user.website_url || '',
    avatar_url: user.avatar_url || '',
    interests_json: Array.isArray(user.interests_json)
      ? user.interests_json
      : safeJsonArray(user.interests_json),
    onboarding_completed: Boolean(user.onboarding_completed),
    role: user.role || 'member',
    private: Boolean(user.is_private)
  };
}

function safeJsonArray(value: unknown) {
  try {
    const parsed = JSON.parse(String(value || '[]'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function createSession(userId: number) {
  const raw = crypto.randomBytes(30).toString('base64url');
  await dbRun('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)', [hashSession(raw), userId, now() + SESSION_MAX_AGE]);
  return raw;
}

export async function deleteSession(request: Request) {
  const token = requestSessionToken(request);
  if (token) await dbRun('DELETE FROM sessions WHERE token=?', [hashSession(token)]);
}

export function sessionCookie(token: string) {
  const secure = process.env.SIR_SECURE_COOKIE === '1' || process.env.VERCEL === '1';
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${SESSION_MAX_AGE}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

export function expiredSessionCookie() {
  const secure = process.env.SIR_SECURE_COOKIE === '1' || process.env.VERCEL === '1';
  return `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}
