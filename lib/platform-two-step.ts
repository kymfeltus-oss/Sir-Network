import 'server-only';

import crypto from 'node:crypto';
import { now, verifyPassword, type UserRow } from '@/lib/auth';
import { dbBool, dbGet, dbRun, dbTransaction } from '@/lib/db';
import { ApiError } from '@/lib/http';
import { recoveryCodeHash, verifyTotp } from '@/lib/login-security';

/* The Platform Administrator's authenticator app and recovery codes, kept in the columns two-step sign-in already has.
   Turning it on here does not change how the account signs in. Recovery, in order: a recovery code; then
   scripts/reset-platform-two-step.mjs, which needs the production database. Support cannot reset it, and nor can any
   other account. */

const RECOVERY_CODES = 10;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function newAuthenticator(user: UserRow) {
  const secret = [...crypto.randomBytes(32)].map(byte => BASE32[byte % 32]).join('');
  const label = encodeURIComponent(`SIR. NETWORK Platform:${user.handle}`);
  return { secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent('SIR. NETWORK Platform')}` };
}

export function requirePassword(user: UserRow, password: string) {
  if (!verifyPassword(password, String(user.password))) throw new ApiError('That password is not correct.', 403);
}

function hashes(value: unknown): string[] {
  let list = value;
  for (let turn = 0; turn < 2 && typeof list === 'string'; turn += 1) try { list = JSON.parse(list); } catch { return []; }
  return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : [];
}

type Stored = { totp_secret: string; recovery_codes: unknown; updated_at: number };
const stored = (user: UserRow) => dbGet<Stored>('SELECT totp_secret,recovery_codes,updated_at FROM user_two_factor WHERE user_id=?', [user.id]);

export const recoveryCodesLeft = async (user: UserRow) => hashes((await stored(user))?.recovery_codes).length;

const note = (user: UserRow, action: string) => dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [user.id, action, user.id, now()]);

/** Eight digits each, so the ordinary sign-in accepts them too when two-step sign-in is on. Shown once; only hashes are kept. */
function newCodes() {
  const codes = new Set<string>();
  while (codes.size < RECOVERY_CODES) codes.add(crypto.randomInt(0, 100_000_000).toString().padStart(8, '0'));
  return [...codes];
}

/** Saves an authenticator once a code from it proves it works. */
export async function saveAuthenticator(user: UserRow, secret: string, code: string) {
  if (!/^[A-Z2-7]{32}$/.test(secret)) throw new ApiError('Start the setup again.', 400);
  if (!verifyTotp(secret, code)) throw new ApiError('That code is not correct. Check the time on your phone and try the next one.', 400);
  const codes = newCodes();
  await dbTransaction(async () => {
    await dbRun(
      'INSERT INTO user_two_factor(user_id,enabled,totp_secret,email_enabled,sms_enabled,recovery_codes,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET totp_secret=excluded.totp_secret,recovery_codes=excluded.recovery_codes,updated_at=excluded.updated_at',
      [user.id, dbBool(false), secret, dbBool(Boolean(user.email_verified_at)), dbBool(Boolean(user.phone_verified_at)), JSON.stringify(codes.map(recoveryCodeHash)), Date.now()]
    );
    await note(user, 'platform.two_step.saved');
  });
  return codes;
}

export async function replaceRecoveryCodes(user: UserRow) {
  const codes = newCodes();
  await dbTransaction(async () => {
    await dbRun('UPDATE user_two_factor SET recovery_codes=?,updated_at=? WHERE user_id=?', [JSON.stringify(codes.map(recoveryCodeHash)), Date.now(), user.id]);
    await note(user, 'platform.two_step.codes_replaced');
  });
  return codes;
}

/** Checks a code from the app, or uses up a recovery code. Returns the secret the proof is signed with. */
export async function checkPlatformCode(user: UserRow, code: string) {
  const row = await stored(user);
  const secret = String(row?.totp_secret || '');
  if (!row || !secret) throw new ApiError('Set up two-step sign-in first.', 409);
  if (/^\d{6}$/.test(code) && verifyTotp(secret, code)) { await note(user, 'platform.unlocked'); return secret; }
  const hash = recoveryCodeHash(code);
  const codes = hashes(row.recovery_codes);
  if (!/^\d{8}$/.test(code) || !codes.includes(hash)) throw new ApiError('That code is not correct.', 400);
  await dbTransaction(async () => {
    // Only while the row is as it was read: two uses of one code at the same moment must not both work.
    const used = await dbGet('UPDATE user_two_factor SET recovery_codes=?,updated_at=? WHERE user_id=? AND updated_at=? RETURNING user_id', [JSON.stringify(codes.filter(item => item !== hash)), Math.max(Date.now(), Number(row.updated_at) + 1), user.id, row.updated_at]);
    if (!used) throw new ApiError('That code was just used. Enter another one.', 409);
    await note(user, 'platform.unlocked_with_recovery_code');
  });
  return secret;
}
