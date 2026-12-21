import { NextResponse } from 'next/server';
import { currentUser, requestRefreshToken } from '@/lib/auth';
import { dbRun } from '@/lib/db';
import { authRequired, handleError, readJson } from '@/lib/http';
import { currentIdentitySessionId, ensureIdentityUserForLegacy } from '@/lib/session-security';

export const runtime = 'nodejs';

export async function DELETE(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const identity = await ensureIdentityUserForLegacy(Number(user.id));
    const data = await readJson(request).catch(() => ({} as Record<string, unknown>));
    const keepCurrent = data.allOther === true;
    const currentSessionId = await currentIdentitySessionId(requestRefreshToken(request));
    if (keepCurrent && currentSessionId) {
      await dbRun('UPDATE identity_sessions SET is_revoked=TRUE WHERE user_id=? AND session_id<>? AND is_revoked=FALSE', [identity.id, currentSessionId]);
    } else {
      await dbRun('UPDATE identity_sessions SET is_revoked=TRUE WHERE user_id=? AND is_revoked=FALSE', [identity.id]);
    }
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
