import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { dbBool, dbGet, dbRun } from '@/lib/db';
import { ApiError, authRequired, handleError, readJson } from '@/lib/http';

export const runtime = 'nodejs';

function bool(value: unknown, fallback: boolean) {
  return typeof value === 'boolean' ? value : fallback;
}

function codeCount(value: unknown) {
  if (Array.isArray(value)) return value.length;
  try {
    const parsed = JSON.parse(String(value || '[]'));
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

export async function GET(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const row = await dbGet<any>('SELECT enabled,email_enabled,sms_enabled,totp_secret,recovery_codes FROM user_two_factor WHERE user_id=?', [user.id]);
    return NextResponse.json({
      enabled: Boolean(row?.enabled),
      emailEnabled: row ? Boolean(row.email_enabled) : Boolean(user.email_verified_at),
      smsEnabled: row ? Boolean(row.sms_enabled) : Boolean(user.phone_verified_at),
      hasTotp: Boolean(row?.totp_secret),
      recoveryCodeCount: codeCount(row?.recovery_codes)
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const data = await readJson(request);
    const current = await dbGet<any>('SELECT * FROM user_two_factor WHERE user_id=?', [user.id]);
    const enabled = bool(data.enabled, Boolean(current?.enabled));
    const emailEnabled = bool(data.emailEnabled, current ? Boolean(current.email_enabled) : Boolean(user.email_verified_at));
    const smsEnabled = bool(data.smsEnabled, current ? Boolean(current.sms_enabled) : Boolean(user.phone_verified_at));
    const hasTotp = Boolean(current?.totp_secret);
    if (enabled && !hasTotp && !(emailEnabled && user.email_verified_at) && !(smsEnabled && user.phone_number && user.phone_verified_at)) {
      throw new ApiError('Enable a verified email, verified phone, or authenticator method before turning on two factor sign in.', 400);
    }
    const at = Date.now();
    await dbRun('INSERT INTO user_two_factor(user_id,enabled,totp_secret,email_enabled,sms_enabled,recovery_codes,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled,email_enabled=excluded.email_enabled,sms_enabled=excluded.sms_enabled,updated_at=excluded.updated_at', [user.id, dbBool(enabled), current?.totp_secret || '', dbBool(emailEnabled), dbBool(smsEnabled), current?.recovery_codes || '[]', at]);
    console.info('[security-2fa]', JSON.stringify({ userId: user.id, enabled, emailEnabled, smsEnabled, at }));
    return NextResponse.json({ ok: true, enabled, emailEnabled, smsEnabled, hasTotp, recoveryCodeCount: codeCount(current?.recovery_codes) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
