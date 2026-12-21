import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { authRequired, handleError } from '@/lib/http';
import { ensureIdentityUserForLegacy, revokeIdentitySession } from '@/lib/session-security';

export const runtime = 'nodejs';

type Context = { params: Promise<{ sessionId: string }> };

export async function DELETE(request: Request, context: Context) {
  try {
    const user = authRequired(await currentUser(request));
    const identity = await ensureIdentityUserForLegacy(Number(user.id));
    const { sessionId } = await context.params;
    if (!/^[A-Za-z0-9_-]{20,100}$/.test(sessionId)) return NextResponse.json({ error: 'Session not found.' }, { status: 404 });
    const revoked = await revokeIdentitySession(Number(identity.id), sessionId);
    if (!revoked) return NextResponse.json({ error: 'Session not found.' }, { status: 404 });
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
