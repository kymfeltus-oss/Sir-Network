import crypto from 'node:crypto';
import { requestCookie, now } from '@/lib/auth';
import { dbAll, dbBool, dbGet, dbRun } from '@/lib/db';

export const TRUSTED_COOKIE = 'sir_trusted_devices';
export const LEGACY_TRUSTED_COOKIE = 'sir_trusted_device';
export const TRUSTED_MAX_AGE = 60 * 60 * 24 * 30;

export function trustedHash(token: string) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function encodeTokens(tokens: string[]) {
  return Buffer.from(JSON.stringify([...new Set(tokens.filter(Boolean))].slice(-10))).toString('base64url');
}

function decodeTokens(value: string) {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    return Array.isArray(parsed) ? parsed.filter(item => typeof item === 'string').slice(-10) : [];
  } catch {
    return [];
  }
}

export function trustedTokens(request: Request) {
  const packed = requestCookie(request, TRUSTED_COOKIE);
  const tokens = packed ? decodeTokens(packed) : [];
  const legacy = requestCookie(request, LEGACY_TRUSTED_COOKIE);
  if (legacy && !tokens.includes(legacy)) tokens.push(legacy);
  return tokens.slice(-10);
}

export function trustedCookie(tokens: string[], maxAge = TRUSTED_MAX_AGE) {
  const secure = process.env.SIR_SECURE_COOKIE === '1' || process.env.VERCEL === '1';
  return `${TRUSTED_COOKIE}=${encodeURIComponent(encodeTokens(tokens))}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export function expiredTrustedDeviceCookies() {
  const secure = process.env.SIR_SECURE_COOKIE === '1' || process.env.VERCEL === '1';
  return [
    trustedCookie([], 0),
    `${LEGACY_TRUSTED_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`,
  ];
}

export async function trustedDeviceRows(request: Request) {
  const tokens = trustedTokens(request);
  const hashes = tokens.map(trustedHash);
  if (!hashes.length) return [] as Array<{ id: number; handle: string; name: string; avatar_url: string; trusted_until: number; device_token_hash: string }>;
  return dbAll<any>(`SELECT u.id,u.handle,u.name,u.avatar_url,td.trusted_until,td.device_token_hash FROM trusted_devices td JOIN identity_users iu ON iu.id=td.user_id JOIN users u ON u.id=iu.legacy_user_id WHERE td.device_token_hash IN (${hashes.map(() => '?').join(',')}) AND td.trusted_until>? ORDER BY td.trusted_until DESC`, [...hashes, now() * 1000]);
}

export async function hasTrustedDevice(request: Request, userId: number) {
  const rows = await trustedDeviceRows(request);
  return rows.some(row => Number(row.id) === userId);
}

export async function addTrustedDevice(userId: number, request: Request) {
  let identity = await dbGet<{ id: number }>('SELECT id FROM identity_users WHERE legacy_user_id=?', [userId]);
  if (!identity) {
    const user = await dbGet<any>('SELECT * FROM users WHERE id=?', [userId]);
    if (!user) throw new Error('Trusted device setup could not be completed.');
    const at = now() * 1000;
    await dbRun('INSERT INTO identity_users(legacy_user_id,email,phone_number,username,password_hash,full_name,account_status,onboarding_step,onboarding_completed,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)', [user.id, user.email?.includes('@phone.sir.network') ? null : user.email, user.phone_number || null, user.handle, user.password, user.name, 'active', user.onboarding_completed ? 'complete' : 'profile_picture', dbBool(user.onboarding_completed), at, at]);
    identity = await dbGet<{ id: number }>('SELECT id FROM identity_users WHERE legacy_user_id=?', [userId]);
  }
  if (!identity) throw new Error('Trusted device setup could not be completed.');
  const token = crypto.randomBytes(32).toString('base64url');
  const at = now() * 1000;
  await dbRun('INSERT INTO trusted_devices(user_id,device_token_hash,user_agent,trusted_until) VALUES(?,?,?,?) ON CONFLICT(user_id,device_token_hash) DO UPDATE SET user_agent=excluded.user_agent,trusted_until=excluded.trusted_until', [identity.id, trustedHash(token), request.headers.get('user-agent') || '', at + TRUSTED_MAX_AGE * 1000]);
  return trustedCookie([...trustedTokens(request), token]);
}
