import { NextResponse } from 'next/server';
import { createSession, expiredDevLoggedOutCookie, sessionCookie, userOutput } from '@/lib/auth';
import { dbGet, dbRun, dbTransaction, ensureDatabaseSchema } from '@/lib/db';
import { ApiError, handleError, readJson, text } from '@/lib/http';
import { challengeCodeHash, LOGIN_CHALLENGE_MAX_ATTEMPTS, recoveryCodeHash, verifyTotp } from '@/lib/login-security';
import { addTrustedDevice } from '@/lib/trusted-device';
import { clearAuthRateLimit, enforceAuthRateLimit } from '@/lib/rate-limit';
import { refreshCookieForUser } from '@/lib/session-security';

export const runtime = 'nodejs';

function recoveryCodes(value: unknown) {
  if (Array.isArray(value)) return value.filter(item => typeof item === 'string');
  try {
    const parsed = JSON.parse(String(value || '[]'));
    return Array.isArray(parsed) ? parsed.filter(item => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export async function POST(request: Request) {
  try {
    await ensureDatabaseSchema();
    const data = await readJson(request);
    const challengeId = text(data.challengeId, 'challengeId', 80);
    const code = text(data.code, 'code', 40);
    const method = text(data.method || '', 'method', 20) || 'email';
    const trustDevice = data.trustDevice === true;
    enforceAuthRateLimit(request, 'login-2fa', challengeId, 5);
    const challenge = await dbGet<any>('SELECT * FROM verification_challenges WHERE challenge_id=? AND purpose=?', [challengeId, 'login_2fa']);
    if (!challenge || challenge.consumed_at != null || Number(challenge.expires_at) <= Math.floor(Date.now() / 1000)) throw new ApiError('That security code expired. Start signing in again.', 410);
    enforceAuthRateLimit(request, 'login-2fa-account', String(challenge.user_id), 5);
    if (Number(challenge.attempts) >= LOGIN_CHALLENGE_MAX_ATTEMPTS) throw new ApiError('Too many incorrect attempts. Start signing in again.', 429);
    // The challenge stores the identity id (identity_users.id); map it back to the legacy users row.
    const user = await dbGet<any>('SELECT u.* FROM identity_users iu JOIN users u ON u.id=iu.legacy_user_id WHERE iu.id=?', [challenge.user_id]);
    if (!user) throw new ApiError('Account unavailable.', 404);
    const twoFactor = await dbGet<any>('SELECT * FROM user_two_factor WHERE user_id=?', [user.id]);
    let valid = false;
    let usedRecoveryHash = '';
    if (method === 'totp') {
      valid = Boolean(twoFactor?.totp_secret) && verifyTotp(String(twoFactor.totp_secret), code);
    } else if (method === 'backup_code') {
      if (!/^\d{8}$/.test(code)) throw new ApiError('Enter your 8 digit recovery code.', 400);
      usedRecoveryHash = recoveryCodeHash(code);
      valid = recoveryCodes(twoFactor?.recovery_codes).includes(usedRecoveryHash);
    } else {
      if (method !== String(challenge.channel)) throw new ApiError('Choose one of the available verification methods.', 400);
      valid = challengeCodeHash(challengeId, code) === String(challenge.code_hash);
    }
    if (!valid) {
      await dbRun('UPDATE verification_challenges SET attempts=attempts+1 WHERE challenge_id=?', [challengeId]);
      const attempts = Number(challenge.attempts) + 1;
      throw new ApiError(attempts >= LOGIN_CHALLENGE_MAX_ATTEMPTS ? 'Too many incorrect attempts. Start signing in again.' : 'That security code is not correct.', attempts >= LOGIN_CHALLENGE_MAX_ATTEMPTS ? 429 : 400);
    }
    clearAuthRateLimit(request, 'login-2fa', challengeId);
    clearAuthRateLimit(request, 'login-2fa-account', String(challenge.user_id));
    await dbTransaction(async () => {
      await dbRun('UPDATE verification_challenges SET consumed_at=? WHERE challenge_id=? AND consumed_at IS NULL', [Math.floor(Date.now() / 1000), challengeId]);
      if (usedRecoveryHash) {
        const remaining = recoveryCodes(twoFactor?.recovery_codes).filter(item => item !== usedRecoveryHash);
        await dbRun('UPDATE user_two_factor SET recovery_codes=?,updated_at=? WHERE user_id=?', [JSON.stringify(remaining), Math.floor(Date.now() / 1000) * 1000, user.id]);
      }
    });
    const session = await createSession(Number(user.id));
    const response = NextResponse.json({ ok: true, user: userOutput(user) }, { headers: { 'Cache-Control': 'no-store' } });
    response.headers.append('Set-Cookie', sessionCookie(session));
    response.headers.append('Set-Cookie', await refreshCookieForUser(Number(user.id), request));
    response.headers.append('Set-Cookie', expiredDevLoggedOutCookie());
    if (trustDevice) response.headers.append('Set-Cookie', await addTrustedDevice(Number(user.id), request));
    return response;
  } catch (error) {
    return handleError(error);
  }
}
