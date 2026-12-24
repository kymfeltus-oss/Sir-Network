import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { createSession, expiredDevLoggedOutCookie, isReviewerAccount, sessionCookie, userOutput, verifyPassword } from '@/lib/auth';
import { dbGet, dbRun, ensureDatabaseSchema } from '@/lib/db';
import { emailVerificationConfigured, emailVerificationTestBypassEnabled } from '@/lib/email-verification';
import { ApiError, handleError, readJson, text } from '@/lib/http';
import { challengeCodeHash, LOGIN_CHALLENGE_TTL_SECONDS, randomNumericCode } from '@/lib/login-security';
import { deliverVerificationCode, maskSignupContact, smsVerificationConfigured } from '@/lib/signup';
import { hasTrustedDevice } from '@/lib/trusted-device';
import { clearAuthRateLimit, enforceAuthRateLimit } from '@/lib/rate-limit';
import { ensureIdentityUserForLegacy, refreshCookieForUser } from '@/lib/session-security';

export const runtime = 'nodejs';

function normalizePhone(value: string) {
  const clean = value.replace(/[+().\s-]/g, '');
  return /^\d{8,15}$/.test(clean) ? `+${clean}` : '';
}

async function findUser(identifier: string) {
  const clean = identifier.trim();
  const normalized = clean.toLowerCase().replace(/^@/, '');
  const phone = normalizePhone(clean);
  return dbGet<any>('SELECT * FROM users WHERE LOWER(email)=? OR LOWER(handle)=? OR phone_number=?', [normalized, normalized, phone || clean]);
}

function availableMethods(user: any, twoFactor: any) {
  const methods: string[] = [];
  if (twoFactor?.enabled && twoFactor.totp_secret) methods.push('totp');
  if ((twoFactor?.enabled ? twoFactor.email_enabled !== false : true) && user.email_verified_at && emailVerificationConfigured()) methods.push('email');
  if ((twoFactor?.enabled ? twoFactor.sms_enabled !== false : true) && user.phone_number && user.phone_verified_at && smsVerificationConfigured()) methods.push('sms');
  if (twoFactor?.enabled && twoFactor.recovery_codes) {
    let codes: unknown[] = [];
    try { codes = Array.isArray(twoFactor.recovery_codes) ? twoFactor.recovery_codes : JSON.parse(String(twoFactor.recovery_codes || '[]')); } catch { codes = []; }
    if (codes.length) methods.push('backup_code');
  }
  return methods;
}

export async function POST(request: Request) {
  try {
    await ensureDatabaseSchema();
    const data = await readJson(request);
    const identifier = text(data.identifier ?? data.contact ?? data.email, 'identifier', 254);
    const password = text(data.password, 'password', 128);
    enforceAuthRateLimit(request, 'login', identifier, 8);
    const user = await findUser(identifier);
    if (!user || !verifyPassword(password, String(user.password))) throw new Error('Invalid credentials.');
    clearAuthRateLimit(request, 'login', identifier);
    // Accounts created before email verification was introduced have a null verification
    // timestamp. Preserve login for the existing founder/admin account instead of treating it
    // like a newly registered unverified account.
    const legacyFounder = Boolean(user.admin) || String(user.role || '').toLowerCase() === 'owner';
    if (!legacyFounder && !user.email_verified_at && !user.phone_verified_at) {
      return NextResponse.json({ verificationRequired: true, contact: user.email, contactType: 'email' }, { status: 403 });
    }

    const trusted = await hasTrustedDevice(request, Number(user.id));
    const twoFactor = await dbGet<any>('SELECT * FROM user_two_factor WHERE user_id=?', [user.id]);
    const methods = availableMethods(user, twoFactor);
    if (Boolean(twoFactor?.enabled) || (!trusted && !isReviewerAccount(user) && !emailVerificationTestBypassEnabled())) {
      if (!methods.length) throw new ApiError('Two factor verification is required, but no verified delivery method is configured for this account.', 503);
      const challengeId = crypto.randomUUID();
      const channel = methods[0];
      const expires = Math.floor(Date.now() / 1000) + LOGIN_CHALLENGE_TTL_SECONDS;
      const contactTarget = channel === 'email' ? String(user.email || '') : channel === 'sms' ? String(user.phone_number || '') : null;
      const code = channel === 'email' || channel === 'sms' ? randomNumericCode() : '';
      // verification_challenges.user_id references identity_users(id), not users(id).
      const identity = await ensureIdentityUserForLegacy(Number(user.id));
      await dbRun('INSERT INTO verification_challenges(challenge_id,user_id,contact_target,channel,code_hash,purpose,attempts,expires_at) VALUES(?,?,?,?,?,?,?,?)', [challengeId, identity.id, contactTarget, channel, challengeCodeHash(challengeId, code || channel), 'login_2fa', 0, expires]);
      try {
        if (channel === 'email' || channel === 'sms') await deliverVerificationCode(channel === 'sms' ? 'phone' : 'email', contactTarget || '', code);
      } catch (error) {
        await dbRun('DELETE FROM verification_challenges WHERE challenge_id=?', [challengeId]).catch(() => undefined);
        throw error;
      }
      const challengeMethods = [channel, ...methods.filter(method => method === 'totp' || method === 'backup_code' || method === channel)];
      return NextResponse.json({ twoFactorRequired: true, challengeId, channel, methods: [...new Set(challengeMethods)], maskedContact: contactTarget ? maskSignupContact(channel === 'sms' ? 'phone' : 'email', contactTarget) : '', user: { name: user.name, handle: user.handle } }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
    }

    const session = await createSession(Number(user.id));
    const response = NextResponse.json(userOutput(user), { headers: { 'Set-Cookie': sessionCookie(session) } });
    response.headers.append('Set-Cookie', await refreshCookieForUser(Number(user.id), request));
    response.headers.append('Set-Cookie', expiredDevLoggedOutCookie());
    return response;
  } catch (error) {
    return handleError(error);
  }
}
