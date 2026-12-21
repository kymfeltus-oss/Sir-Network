import crypto from 'node:crypto';
import { createSession, hashSession, now, refreshCookie, type UserRow } from '@/lib/auth';
import { dbAll, dbBool, dbGet, dbRun, dbTransaction } from '@/lib/db';

export type IdentityUserRow = {
  id: number;
  legacy_user_id: number;
  username: string;
  full_name: string;
  email: string | null;
  phone_number: string | null;
  date_of_birth: string | null;
  onboarding_step: string;
  onboarding_completed: boolean | number;
};

export const REFRESH_SESSION_MAX_AGE = 60 * 60 * 24 * 30;

function requestIp(request: Request) {
  return String(request.headers.get('x-forwarded-for') || request.headers.get('x-real-ip') || '').split(',')[0].trim().slice(0, 120) || null;
}

function deviceName(userAgent: string) {
  if (/iphone|ipad|ipod/i.test(userAgent)) return 'Apple mobile device';
  if (/android/i.test(userAgent)) return 'Android mobile device';
  if (/macintosh|mac os/i.test(userAgent)) return 'Mac';
  if (/windows/i.test(userAgent)) return 'Windows PC';
  if (/linux/i.test(userAgent)) return 'Linux device';
  return 'Web browser';
}

function deviceFingerprint(request: Request) {
  const userAgent = String(request.headers.get('user-agent') || 'unknown');
  const language = String(request.headers.get('accept-language') || '');
  return crypto.createHash('sha256').update(`${userAgent}|${language}|${requestIp(request) || ''}`).digest('hex');
}

function locationLabel(request: Request) {
  return String(request.headers.get('x-vercel-ip-city') || request.headers.get('cf-ipcity') || '').trim().slice(0, 100) || null;
}

/** Ensures legacy accounts participate in the identity graph without changing their legacy id. */
export async function ensureIdentityUserForLegacy(legacyUserId: number) {
  let identity = await dbGet<IdentityUserRow>('SELECT * FROM identity_users WHERE legacy_user_id=?', [legacyUserId]);
  if (identity) return identity;
  const user = await dbGet<UserRow>('SELECT * FROM users WHERE id=?', [legacyUserId]);
  if (!user) throw new Error('Account unavailable.');
  const at = now() * 1000;
  await dbRun(
    'INSERT INTO identity_users(legacy_user_id,email,phone_number,username,password_hash,full_name,account_status,onboarding_step,onboarding_completed,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(legacy_user_id) DO NOTHING',
    [user.id, user.email?.includes('@phone.sir.network') ? null : user.email, user.phone_number || null, user.handle, user.password, user.name, 'active', user.onboarding_completed ? 'complete' : 'profile_picture', dbBool(user.onboarding_completed), at, at]
  );
  identity = await dbGet<IdentityUserRow>('SELECT * FROM identity_users WHERE legacy_user_id=?', [legacyUserId]);
  if (!identity) throw new Error('Account identity could not be prepared.');
  await dbRun('INSERT INTO social_profiles(user_id,avatar_url,bio,website_url,is_private,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id) DO NOTHING', [identity.id, user.avatar_url || '', user.bio || '', user.website_url || '', dbBool(user.is_private), at]);
  return identity;
}

export async function issueRefreshSession(legacyUserId: number, request: Request) {
  const identity = await ensureIdentityUserForLegacy(legacyUserId);
  const rawToken = crypto.randomBytes(48).toString('base64url');
  const sessionId = crypto.randomUUID();
  const at = now() * 1000;
  await dbRun(
    'INSERT INTO identity_sessions(session_id,user_id,device_fingerprint,device_name,ip_address,location_label,refresh_token_hash,last_active_at,expires_at,is_revoked) VALUES(?,?,?,?,?,?,?,?,?,FALSE)',
    [sessionId, identity.id, deviceFingerprint(request), deviceName(String(request.headers.get('user-agent') || '')), requestIp(request), locationLabel(request), hashSession(rawToken), at, at + REFRESH_SESSION_MAX_AGE * 1000]
  );
  return { rawToken, sessionId, identityId: Number(identity.id) };
}

export async function refreshCookieForUser(legacyUserId: number, request: Request) {
  const issued = await issueRefreshSession(legacyUserId, request);
  return refreshCookie(issued.rawToken);
}

export async function rotateRefreshSession(refreshToken: string) {
  const hash = hashSession(refreshToken);
  const row = await dbGet<any>(
    'SELECT s.*,iu.legacy_user_id FROM identity_sessions s JOIN identity_users iu ON iu.id=s.user_id WHERE s.refresh_token_hash=? AND s.is_revoked=FALSE',
    [hash]
  );
  if (!row || Number(row.expires_at) <= now() * 1000 || !row.legacy_user_id) return null;
  const user = await dbGet<UserRow>('SELECT * FROM users WHERE id=?', [row.legacy_user_id]);
  if (!user) return null;
  return { user, oldSessionId: String(row.session_id), identityId: Number(row.user_id) };
}

export async function rotateRefreshSessionWithRequest(refreshToken: string, request: Request) {
  const current = await rotateRefreshSession(refreshToken);
  if (!current) return null;
  let nextRawToken = '';
  let nextSessionId = '';
  let accessToken = '';
  await dbTransaction(async () => {
    await dbRun('UPDATE identity_sessions SET is_revoked=TRUE WHERE session_id=? AND is_revoked=FALSE', [current.oldSessionId]);
    accessToken = await createSession(Number(current.user.id));
    const issued = await issueRefreshSession(Number(current.user.id), request);
    nextRawToken = issued.rawToken;
    nextSessionId = issued.sessionId;
  });
  if (!nextRawToken || !nextSessionId) return null;
  return { user: current.user, accessToken, refreshToken: nextRawToken, sessionId: nextSessionId, identityId: current.identityId };
}

export async function listIdentitySessions(identityId: number) {
  return dbAll<any>('SELECT session_id,device_name,ip_address,location_label,last_active_at,expires_at,is_revoked FROM identity_sessions WHERE user_id=? AND is_revoked=FALSE AND expires_at>? ORDER BY last_active_at DESC', [identityId, now() * 1000]);
}

export async function currentIdentitySessionId(refreshToken: string) {
  if (!refreshToken) return '';
  const row = await dbGet<{ session_id: string }>('SELECT session_id FROM identity_sessions WHERE refresh_token_hash=? AND is_revoked=FALSE', [hashSession(refreshToken)]);
  return row?.session_id || '';
}

export async function revokeIdentitySession(identityId: number, sessionId: string) {
  const result = await dbRun('UPDATE identity_sessions SET is_revoked=TRUE WHERE user_id=? AND session_id=? AND is_revoked=FALSE', [identityId, sessionId]);
  return Number((result as { changes?: number; count?: number })?.changes ?? (result as { count?: number })?.count ?? 0) > 0;
}
