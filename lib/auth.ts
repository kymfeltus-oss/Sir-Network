import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { dbGet, dbRun, ensureDatabaseSchema, type DbRow } from './db';
import { ApiError } from './http';
import { SUPPORT_EMAIL } from './legal';
import { MINIMUM_AGE, suspendedAccount, underageAccount } from './suspension';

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
  birth_year?: number | null;
  email_verified_at?: number | null;
  phone_number?: string | null;
  phone_verified_at?: number | null;
};

export const SESSION_COOKIE = 'sir_session';
export const SESSION_MAX_AGE = 60 * 15;
export const REFRESH_COOKIE = 'sir_refresh';
export const REFRESH_MAX_AGE = 60 * 60 * 24 * 30;
export const DEV_LOGGED_OUT_COOKIE = 'sir_logged_out';
const LOCAL_TEST_USER_EMAIL = 'local-test-admin@sir.local';
const LOCAL_TEST_USER_HANDLE = 'local_test_admin';
let localTestUserCache: UserRow | null = null;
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

/** New account passwords use bcrypt cost 12; the scrypt branch below remains for existing accounts. */
export function hashModernPassword(password: string) {
  return bcrypt.hashSync(password, 12);
}

export function verifyPassword(password: string, stored: string) {
  if (/^\$2[aby]\$\d{2}\$/.test(String(stored || ''))) {
    try { return bcrypt.compareSync(password, stored); } catch { return false; }
  }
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
  return requestCookie(request, SESSION_COOKIE);
}

export function requestRefreshToken(request: Request) {
  return requestCookie(request, REFRESH_COOKIE);
}

export function requestCookie(request: Request, name: string) {
  return parseCookies(request.headers.get('cookie')).get(name) || '';
}

/** Local development only: a production build, or anything running on Vercel, never signs a visitor in without an account. */
export function devAuthBypassConfigured(request: Request) {
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL || process.env.VERCEL_ENV) return false;
  const configured = String(process.env.DEV_AUTH_BYPASS || process.env.SIR_LOCAL_AUTH_BYPASS || '').toLowerCase();
  if (!['1', 'true'].includes(configured)) return false;
  const host = String(request.headers.get('x-forwarded-host') || request.headers.get('host') || '').split(',')[0].trim().split(':')[0].toLowerCase();
  return ['localhost', '127.0.0.1', '::1', 'sir-network.internal'].includes(host);
}

export function devAuthBypassEnabled(request: Request) {
  return devAuthBypassConfigured(request) && requestCookie(request, DEV_LOGGED_OUT_COOKIE) !== '1';
}

async function localTestUser() {
  if (localTestUserCache) return localTestUserCache;
  const existing = await dbGet<UserRow>('SELECT * FROM users WHERE email=?', [LOCAL_TEST_USER_EMAIL]);
  if (existing) {
    // Staff for this local server only. Writing it down would give the account its access back in whatever database is connected.
    localTestUserCache = { ...existing, admin: 1, role: 'owner', onboarding_completed: 1, email_verified_at: existing.email_verified_at || now() };
    return localTestUserCache;
  }
  await dbRun('INSERT INTO users(email,handle,name,password,created,admin,onboarding_completed,role,email_verified_at) VALUES(?,?,?,?,?,TRUE,TRUE,?,?)', [
    LOCAL_TEST_USER_EMAIL,
    LOCAL_TEST_USER_HANDLE,
    'Local Test Admin',
    hashPassword(crypto.randomBytes(32).toString('base64url')),
    now(),
    'owner',
    now()
  ]);
  const created = await dbGet<UserRow>('SELECT * FROM users WHERE email=?', [LOCAL_TEST_USER_EMAIL]);
  if (!created) throw new Error('Local test user could not be created.');
  localTestUserCache = created;
  return localTestUserCache;
}

export async function currentUser(request: Request) {
  await ensureDatabaseSchema();
  const token = requestSessionToken(request);
  const refreshToken = requestRefreshToken(request);
  const user = token ? await dbGet<UserRow>(
    `SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND NOT ${underageAccount('u.id')}`,
    [hashSession(token), now()]
  ) : null;
  if (user) {
    if (refreshToken) await dbRun('UPDATE identity_sessions SET last_active_at=? WHERE refresh_token_hash=? AND is_revoked=FALSE', [now() * 1000, hashSession(refreshToken)]).catch(() => undefined);
    return user;
  }
  if (refreshToken) {
    const refreshUser = await dbGet<UserRow>(
      `SELECT u.* FROM identity_sessions s JOIN identity_users iu ON iu.id=s.user_id JOIN users u ON u.id=iu.legacy_user_id WHERE s.refresh_token_hash=? AND s.is_revoked=FALSE AND s.expires_at>? AND NOT ${underageAccount('u.id')}`,
      [hashSession(refreshToken), now() * 1000]
    );
    if (refreshUser) return refreshUser;
  }
  return devAuthBypassEnabled(request) ? localTestUser() : null;
}

export function userOutput(user: UserRow | null) {
  if (!user) return null;
  return {
    id: user.id,
    handle: user.handle,
    name: user.name,
    email: user.email,
    phone_number: user.phone_number || null,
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

/**
 * The account App Store and Google Play reviewers sign in with, named by REVIEWER_DEMO_EMAIL. They cannot read its inbox,
 * so a new device needs only its password. Never staff: that would leave a password as the only lock on the admin tools.
 */
export function isReviewerAccount(user: Pick<UserRow, 'email' | 'admin' | 'role'>) {
  const reviewer = String(process.env.REVIEWER_DEMO_EMAIL || '').trim().toLowerCase();
  if (!reviewer || String(user.email || '').trim().toLowerCase() !== reviewer) return false;
  const staffEmails = String(process.env.ADMIN_EMAILS || '').toLowerCase().split(/[\s,]+/);
  return !user.admin && !staffEmails.includes(reviewer) && !['owner', 'admin', 'producer'].includes(String(user.role || '').toLowerCase());
}

export async function createSession(userId: number) {
  // Every way of signing in ends here, so a suspended account gets no new session.
  if (await dbGet(`SELECT 1 AS ok FROM users u WHERE u.id=? AND ${suspendedAccount('u.id')}`, [userId])) throw new ApiError(`This account is suspended. Email ${SUPPORT_EMAIL} if you think this is a mistake.`, 403);
  if (await dbGet(`SELECT 1 AS ok FROM users u WHERE u.id=? AND ${underageAccount('u.id')}`, [userId])) throw new ApiError(`SIR. NETWORK is for adults ${MINIMUM_AGE} and older. This account is on hold until its owner turns ${MINIMUM_AGE}, and nothing in it has been deleted. Email ${SUPPORT_EMAIL} if the birth date is wrong.`, 403);
  const raw = crypto.randomBytes(30).toString('base64url');
  await dbRun('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)', [hashSession(raw), userId, now() + SESSION_MAX_AGE]);
  return raw;
}

export async function deleteSession(request: Request) {
  await ensureDatabaseSchema();
  const token = requestSessionToken(request);
  if (token) await dbRun('DELETE FROM sessions WHERE token=?', [hashSession(token)]);
  const refreshToken = requestRefreshToken(request);
  if (refreshToken) await dbRun('UPDATE identity_sessions SET is_revoked=TRUE WHERE refresh_token_hash=?', [hashSession(refreshToken)]);
}

export function sessionCookie(token: string) {
  const secure = process.env.SIR_SECURE_COOKIE === '1' || process.env.VERCEL === '1';
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${SESSION_MAX_AGE}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export function expiredSessionCookie() {
  const secure = process.env.SIR_SECURE_COOKIE === '1' || process.env.VERCEL === '1';
  return `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export function refreshCookie(token: string) {
  const secure = process.env.SIR_SECURE_COOKIE === '1' || process.env.VERCEL === '1';
  return `${REFRESH_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${REFRESH_MAX_AGE}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export function expiredRefreshCookie() {
  const secure = process.env.SIR_SECURE_COOKIE === '1' || process.env.VERCEL === '1';
  return `${REFRESH_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export function devLoggedOutCookie() {
  const secure = process.env.SIR_SECURE_COOKIE === '1' || process.env.VERCEL === '1';
  return `${DEV_LOGGED_OUT_COOKIE}=1; Path=/; Max-Age=300; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export function expiredDevLoggedOutCookie() {
  const secure = process.env.SIR_SECURE_COOKIE === '1' || process.env.VERCEL === '1';
  return `${DEV_LOGGED_OUT_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}
