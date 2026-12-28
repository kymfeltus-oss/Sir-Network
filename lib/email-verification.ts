import crypto from 'node:crypto';
import { dbGet, dbRun, dbTransaction } from '@/lib/db';
import { ApiError } from '@/lib/http';
import { createSession, now, sessionCookie, type UserRow } from '@/lib/auth';

const VERIFICATION_TTL_SECONDS = 24 * 60 * 60;
const RESEND_WINDOW_SECONDS = 60 * 60;
const RESEND_LIMIT = 5;

function resendApiKey() {
  return String(process.env.RESEND_API_KEY || '').trim();
}

function emailFrom() {
  return String(process.env.EMAIL_FROM || '').trim();
}

export function emailVerificationTestBypassEnabled() {
  const nodeEnv = String(process.env.NODE_ENV || '').trim().toLowerCase();
  const vercelEnv = String(process.env.VERCEL_ENV || '').trim().toLowerCase();
  if (vercelEnv === 'production' || (String(process.env.VERCEL || '').trim() === '1' && nodeEnv === 'production')) return false;
  if (nodeEnv === 'test') return true;
  const explicitSkip = ['1', 'true', 'yes'].includes(String(process.env.SKIP_TEST_EMAILS || '').trim().toLowerCase());
  if (!explicitSkip) return false;
  const databaseUrl = String(process.env.DATABASE_URL || process.env.DATABASE_URL_DATABASE_URL || process.env.DATABASE_URL_POSTGRES_URL || process.env.POSTGRES_URL || '').trim();
  if (process.env.SIR_DB) return true;
  try {
    return ['127.0.0.1', 'localhost', '::1'].includes(new URL(databaseUrl).hostname);
  } catch {
    return false;
  }
}

export function emailVerificationConfigured() {
  return emailVerificationTestBypassEnabled() || Boolean(resendApiKey() && emailFrom());
}

export function requireEmailVerificationDelivery() {
  if (!emailVerificationConfigured()) throw new ApiError('Email verification is not configured for this deployment.', 503);
}

function tokenHash(token: string) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function publicBaseUrl(request: Request) {
  const configured = String(process.env.BASE_PUBLIC_URL || process.env.NEXT_PUBLIC_SITE_URL || '').trim();
  const candidate = configured || new URL(request.url).origin;
  try {
    const url = new URL(candidate);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid URL');
    return url.origin;
  } catch {
    return new URL(request.url).origin;
  }
}

function escapeHtml(value: string) {
  return value.replace(/[&<>'"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[character] || character));
}

async function sendVerificationEmail(email: string, name: string, url: string) {
  if (emailVerificationTestBypassEnabled()) return;
  requireEmailVerificationDelivery();
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${resendApiKey()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: emailFrom(),
      to: [email],
      subject: 'Verify your SIR. NETWORK account',
      text: `Hi ${name || 'there'},\n\nVerify your SIR. NETWORK account by opening this link:\n${url}\n\nThis link expires in 24 hours. If you did not create this account, you can ignore this email.`,
      html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#111"><p style="font-size:12px;letter-spacing:.12em;font-weight:700;color:#e9005b">SIR. NETWORK</p><h1>Verify your account.</h1><p>Hi ${escapeHtml(name || 'there')},</p><p>Confirm your email to finish creating your SIR. NETWORK account.</p><p><a href="${escapeHtml(url)}" style="display:inline-block;padding:14px 20px;background:#d8fa82;color:#111;text-decoration:none;font-weight:700">Verify email</a></p><p style="color:#666;font-size:13px">This link expires in 24 hours. If you did not create this account, you can ignore this email.</p></div>`
    })
  });
  if (!response.ok) {
    await response.text().catch(() => undefined);
    throw new ApiError('Verification email could not be sent. Please try again shortly.', 503);
  }
}

/** Says what the code is for: whoever gets it unasked must know that someone is trying to take over the platform tools. */
export async function sendAuthenticatorCodeEmail(email: string, code: string) {
  if (emailVerificationTestBypassEnabled()) return;
  requireEmailVerificationDelivery();
  const about = 'Someone signed in to your account is registering an authenticator app for the SIR. NETWORK platform tools.';
  const warning = 'It expires in 10 minutes. Never share it. If this was not you, do not use the code, and change your password now.';
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${resendApiKey()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: emailFrom(),
      to: [email],
      subject: 'SIR. NETWORK: confirm your new authenticator',
      text: `${about}\n\nTo confirm it is you, enter this code: ${code}\n\n${warning}`,
      html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#111"><p style="font-size:12px;letter-spacing:.12em;font-weight:700;color:#e9005b">SIR. NETWORK</p><h1>Confirm your new authenticator</h1><p>${about}</p><p>To confirm it is you, enter this code:</p><p style="font-size:32px;letter-spacing:.28em;font-weight:800;color:#111">${escapeHtml(code)}</p><p style="color:#666;font-size:13px">${warning}</p></div>`
    })
  });
  if (!response.ok) {
    await response.text().catch(() => undefined);
    throw new ApiError('The confirmation email could not be sent. Please try again shortly.', 503);
  }
}

export async function sendVerificationCodeEmail(email: string, name: string, code: string) {
  if (emailVerificationTestBypassEnabled()) return;
  requireEmailVerificationDelivery();
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${resendApiKey()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: emailFrom(),
      to: [email],
      subject: 'Your SIR. NETWORK confirmation code',
      text: `Hi ${name || 'there'},\n\nYour SIR. NETWORK confirmation code is ${code}. It expires in 10 minutes. If you did not request this code, you can ignore this message.`,
      html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#111"><p style="font-size:12px;letter-spacing:.12em;font-weight:700;color:#e9005b">SIR. NETWORK</p><h1>Your confirmation code</h1><p>Hi ${escapeHtml(name || 'there')},</p><p>Enter this code to continue creating your account:</p><p style="font-size:32px;letter-spacing:.28em;font-weight:800;color:#111">${escapeHtml(code)}</p><p style="color:#666;font-size:13px">This code expires in 10 minutes. If you did not request it, you can ignore this message.</p></div>`
    })
  });
  if (!response.ok) {
    await response.text().catch(() => undefined);
    throw new ApiError('Confirmation email could not be sent. Please try again shortly.', 503);
  }
}

export async function issueEmailVerification(userId: number, email: string, name: string, request: Request) {
  if (emailVerificationTestBypassEnabled()) {
    await dbRun('UPDATE users SET email_verified_at=? WHERE id=?', [now(), userId]);
    return;
  }
  requireEmailVerificationDelivery();
  const recent = await dbGet<{ count: number }>('SELECT COUNT(*) AS count FROM email_verification_tokens WHERE user_id=? AND created>?', [userId, now() - RESEND_WINDOW_SECONDS]);
  if (Number(recent?.count || 0) >= RESEND_LIMIT) throw new ApiError('Too many verification emails were requested. Please try again later.', 429);
  const token = crypto.randomBytes(32).toString('base64url');
  const hash = tokenHash(token);
  const created = now();
  await dbTransaction(async () => {
    await dbRun('UPDATE email_verification_tokens SET used_at=? WHERE user_id=? AND used_at IS NULL', [created, userId]);
    await dbRun('INSERT INTO email_verification_tokens(token_hash,user_id,expires,created) VALUES(?,?,?,?)', [hash, userId, created + VERIFICATION_TTL_SECONDS, created]);
  });
  try {
    await sendVerificationEmail(email, name, `${publicBaseUrl(request)}/account?mode=verify&token=${encodeURIComponent(token)}`);
  } catch (error) {
    await dbRun('UPDATE email_verification_tokens SET used_at=? WHERE token_hash=? AND used_at IS NULL', [now(), hash]).catch(() => undefined);
    throw error;
  }
}

export async function verifyEmailToken(token: string) {
  const clean = token.trim();
  if (!/^[A-Za-z0-9_-]{40,100}$/.test(clean)) throw new ApiError('That verification link is invalid or expired.', 400);
  return dbTransaction(async () => {
    const row = await dbGet<UserRow & { token_hash: string; expires: number; used_at: number | null }>(
      'SELECT u.*,t.token_hash,t.expires,t.used_at FROM email_verification_tokens t JOIN users u ON u.id=t.user_id WHERE t.token_hash=?',
      [tokenHash(clean)]
    );
    if (!row || row.used_at != null || Number(row.expires) <= now()) throw new ApiError('That verification link is invalid or expired.', 400);
    const verifiedAt = now();
    await dbRun('UPDATE users SET email_verified_at=? WHERE id=?', [verifiedAt, row.id]);
    await dbRun('UPDATE email_verification_tokens SET used_at=? WHERE token_hash=? AND used_at IS NULL', [verifiedAt, row.token_hash]);
    const session = await createSession(Number(row.id));
    return { user: { ...row, email_verified_at: verifiedAt }, session: sessionCookie(session) };
  });
}

export async function resendEmailVerification(email: string, request: Request) {
  requireEmailVerificationDelivery();
  const user = await dbGet<UserRow>('SELECT * FROM users WHERE LOWER(email)=LOWER(?)', [email.toLowerCase()]);
  if (!user || user.email_verified_at) return { ok: true };
  await issueEmailVerification(Number(user.id), String(user.email), String(user.name), request);
  return { ok: true };
}
