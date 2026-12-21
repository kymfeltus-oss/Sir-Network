import { NextResponse } from 'next/server';
import { currentUser, sessionCookie, userOutput, createSession } from '@/lib/auth';
import { accountCenterPayload } from '@/lib/account-center';
import { dbGet } from '@/lib/db';
import { ApiError, authRequired, handleError, integer, readJson } from '@/lib/http';
import { refreshCookieForUser } from '@/lib/session-security';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const data = await readJson(request);
    const targetIdentityId = integer(data.userId, 'userId', 1, Number.MAX_SAFE_INTEGER);
    const target = await dbGet<any>(
      `SELECT u.* FROM accounts_center_links current_link
        JOIN accounts_center_links target_link ON target_link.center_group_id=current_link.center_group_id
        JOIN identity_users iu ON iu.id=target_link.user_id
        JOIN users u ON u.id=iu.legacy_user_id
        WHERE current_link.user_id=(SELECT id FROM identity_users WHERE legacy_user_id=?) AND iu.id=?`,
      [user.id, targetIdentityId]
    );
    if (!target) throw new ApiError('That profile is not linked to this Accounts Center.', 403);
    console.info('[security-account-switch]', JSON.stringify({ actor: user.id, target: target.id, at: Date.now() }));
    const session = await createSession(Number(target.id));
    const response = NextResponse.json({ ok: true, user: userOutput(target), account: await accountCenterPayload(target, request) }, { headers: { 'Cache-Control': 'no-store', 'Set-Cookie': sessionCookie(session) } });
    response.headers.append('Set-Cookie', await refreshCookieForUser(Number(target.id), request));
    return response;
  } catch (error) {
    return handleError(error);
  }
}
