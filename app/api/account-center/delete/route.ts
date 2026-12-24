import { NextResponse } from 'next/server';
import { deleteAccount, deletionSummary } from '@/lib/account-deletion';
import { currentUser, devAuthBypassConfigured, devLoggedOutCookie, expiredDevLoggedOutCookie, expiredRefreshCookie, expiredSessionCookie, verifyPassword } from '@/lib/auth';
import { ApiError, authRequired, handleError, readJson } from '@/lib/http';
import { clearAuthRateLimit, enforceAuthRateLimit } from '@/lib/rate-limit';
import { expiredTrustedDeviceCookies } from '@/lib/trusted-device';

export const runtime = 'nodejs';

/** What the signed-in person would lose, for the confirmation step. */
export async function GET(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    return NextResponse.json(await deletionSummary(user), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}

/** Deletes the signed-in account. It takes the password again and the word DELETE, then signs this device out. */
export async function POST(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const data = await readJson(request);
    if (data.confirm !== 'DELETE') throw new ApiError('Type DELETE to confirm.', 400);
    const password = typeof data.password === 'string' ? data.password : '';
    if (!password) throw new ApiError('Enter your password to confirm.', 400);
    enforceAuthRateLimit(request, 'account-delete', String(user.id), 8);
    if (!verifyPassword(password, String(user.password))) throw new ApiError('Your password is not correct.', 403);
    await deleteAccount(user);
    clearAuthRateLimit(request, 'account-delete', String(user.id));

    const headers = new Headers({ 'Cache-Control': 'no-store' });
    for (const cookie of [expiredSessionCookie(), expiredRefreshCookie(), ...expiredTrustedDeviceCookies(), devAuthBypassConfigured(request) ? devLoggedOutCookie() : expiredDevLoggedOutCookie()]) headers.append('Set-Cookie', cookie);
    return NextResponse.json({ ok: true }, { headers });
  } catch (error) {
    return handleError(error);
  }
}
