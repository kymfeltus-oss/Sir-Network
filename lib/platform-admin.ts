import 'server-only';

import crypto from 'node:crypto';
import { currentUser, requestCookie, type UserRow } from '@/lib/auth';
import { dbGet } from '@/lib/db';

/* The Platform Administrator: the one account in charge of money, member data, exports, the audit log and suspensions.
   PLATFORM_ADMIN_USER_ID (a server setting) names it, by account id. No role, flag, page or request can: an owner,
   administrator or producer is not the Platform Administrator, and nothing in the app can change who is. Handing the
   platform over means changing that setting. Empty or wrong, nobody is, and everything it guards stays shut.

   The account must also prove two-step sign-in in this browser (lib/platform-two-step.ts) before anything opens. */

/** none: another account. setup: no authenticator yet. verify: a code is needed. verified: open. */
export type PlatformStatus = 'none' | 'setup' | 'verify' | 'verified';

export type PlatformAuth =
  | { ok: true; user: UserRow }
  | { ok: false; status: 401 | 403; code: 'SIGN_IN' | 'PLATFORM_ADMIN_ONLY' | 'TWO_STEP_SETUP' | 'TWO_STEP_REQUIRED'; message: string };

const COOKIE = 'sir_platform';
/** How long one code keeps the platform tools open in one browser. */
export const PLATFORM_ACCESS_SECONDS = 4 * 60 * 60;

export function platformAdminId() {
  const value = String(process.env.PLATFORM_ADMIN_USER_ID || '').trim();
  const id = /^[1-9]\d*$/.test(value) ? Number(value) : 0;
  return Number.isSafeInteger(id) ? id : 0;
}

/** Who the account is, not whether it may act now: that is platformStatus(). */
export function isPlatformAdmin(user: Pick<UserRow, 'id' | 'role'> | null | undefined) {
  const id = platformAdminId();
  return id > 0 && Number(user?.id) === id && String(user?.role || '').toLowerCase() !== 'deleted';
}

/* The proof is signed with the authenticator secret and the password, so replacing either one ends it everywhere. It
   opens nothing alone: the browser must also be signed in as this account. Signing out removes it (app/api/logout). It is
   not tied to the session token, which is replaced every 15 minutes. */
function sign(user: UserRow, secret: string, expires: number) {
  const key = crypto.createHash('sha256').update(`platform-access\n${secret}\n${user.password}`).digest();
  return crypto.createHmac('sha256', key).update(`${user.id}\n${expires}`).digest('base64url');
}

function cookie(value: string, maxAge: number) {
  const secure = process.env.SIR_SECURE_COOKIE === '1' || process.env.VERCEL === '1';
  return `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

/** Sent after a correct code, and never otherwise. */
export function platformAccessCookie(user: UserRow, secret: string) {
  const expires = Math.floor(Date.now() / 1000) + PLATFORM_ACCESS_SECONDS;
  return cookie(`${expires}.${sign(user, secret, expires)}`, PLATFORM_ACCESS_SECONDS);
}
export const expiredPlatformAccessCookie = () => cookie('', 0);

export async function platformStatus(request: Request, user: UserRow | null): Promise<PlatformStatus> {
  if (!user || !isPlatformAdmin(user)) return 'none';
  const secret = String((await dbGet<{ totp_secret: string }>('SELECT totp_secret FROM user_two_factor WHERE user_id=?', [user.id]))?.totp_secret || '');
  if (!secret) return 'setup';
  const [until, given = ''] = requestCookie(request, COOKIE).split('.');
  const expires = /^\d{1,12}$/.test(until) ? Number(until) : 0;
  if (expires <= Date.now() / 1000) return 'verify';
  const expected = Buffer.from(sign(user, secret, expires));
  const actual = Buffer.from(given);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual) ? 'verified' : 'verify';
}

/** The guard for everything only the Platform Administrator may see or do. */
export async function requirePlatformAdmin(request: Request): Promise<PlatformAuth> {
  const user = await currentUser(request);
  if (!user) return { ok: false, status: 401, code: 'SIGN_IN', message: 'Sign in to continue.' };
  const status = await platformStatus(request, user);
  if (status === 'verified') return { ok: true, user };
  if (status === 'setup') return { ok: false, status: 403, code: 'TWO_STEP_SETUP', message: 'Set up two-step sign-in to open the platform tools.' };
  if (status === 'verify') return { ok: false, status: 403, code: 'TWO_STEP_REQUIRED', message: 'Enter a two-step code to open the platform tools.' };
  return { ok: false, status: 403, code: 'PLATFORM_ADMIN_ONLY', message: 'Only the Platform Administrator can do this.' };
}

export function platformResponse(auth: Exclude<PlatformAuth, { ok: true }>) {
  return Response.json({ detail: auth.message, error: auth.message, code: auth.code }, { status: auth.status, headers: { 'Cache-Control': 'no-store' } });
}
