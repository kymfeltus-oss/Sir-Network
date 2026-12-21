import { NextResponse } from 'next/server';
import { currentUser, createSession, hashModernPassword, sessionCookie, verifyPassword } from '@/lib/auth';
import { dbRun, dbTransaction } from '@/lib/db';
import { ApiError, authRequired, handleError, readJson } from '@/lib/http';
import { validateSignupPassword } from '@/lib/signup';
import { refreshCookieForUser } from '@/lib/session-security';

export const runtime = 'nodejs';

export async function PATCH(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const data = await readJson(request);
    const currentPassword = typeof data.currentPassword === 'string' ? data.currentPassword : '';
    const newPassword = typeof data.newPassword === 'string' ? data.newPassword : '';
    if (!currentPassword || !newPassword) throw new ApiError('Enter your current password and a new password.', 400);
    if (!verifyPassword(currentPassword, String(user.password))) throw new ApiError('Your current password is not correct.', 401);
    const passwordError = validateSignupPassword(newPassword);
    if (passwordError) throw new ApiError(passwordError, 400);
    const passwordHash = hashModernPassword(newPassword);
    await dbTransaction(async () => {
      await dbRun('UPDATE users SET password=? WHERE id=?', [passwordHash, user.id]);
      await dbRun('UPDATE identity_users SET password_hash=?,updated_at=? WHERE legacy_user_id=?', [passwordHash, Date.now(), user.id]);
      await dbRun('DELETE FROM sessions WHERE user_id=?', [user.id]);
      await dbRun('UPDATE identity_sessions SET is_revoked=TRUE WHERE user_id=(SELECT id FROM identity_users WHERE legacy_user_id=?)', [user.id]);
    });
    const accessToken = await createSession(Number(user.id));
    const response = NextResponse.json({ ok: true, message: 'Password changed. Other devices were signed out.' }, { headers: { 'Cache-Control': 'no-store', 'Set-Cookie': sessionCookie(accessToken) } });
    response.headers.append('Set-Cookie', await refreshCookieForUser(Number(user.id), request));
    console.info('[security-password-change]', JSON.stringify({ userId: user.id, at: Date.now() }));
    return response;
  } catch (error) {
    return handleError(error);
  }
}
