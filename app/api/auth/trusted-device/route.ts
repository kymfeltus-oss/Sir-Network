import { NextResponse } from 'next/server';
import { currentUser, createSession, expiredDevLoggedOutCookie, sessionCookie, userOutput } from '@/lib/auth';
import { dbGet, ensureDatabaseSchema } from '@/lib/db';
import { authRequired, handleError, readJson } from '@/lib/http';
import { addTrustedDevice, LEGACY_TRUSTED_COOKIE, trustedCookie, trustedDeviceRows } from '@/lib/trusted-device';
import { refreshCookieForUser } from '@/lib/session-security';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    await ensureDatabaseSchema();
    const rows = await trustedDeviceRows(request);
    const profiles = rows.map(row => ({ id: Number(row.id), handle: String(row.handle), name: String(row.name), avatar_url: String(row.avatar_url || '') }));
    return NextResponse.json({ available: profiles.length > 0, profiles, user: profiles[0] || null }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: Request) {
  try {
    await ensureDatabaseSchema();
    const data = await readJson(request);
    const action = data.action === 'sign-in' ? 'sign-in' : data.save === true ? 'save' : 'remove';
    if (action === 'sign-in') {
      const profiles = await trustedDeviceRows(request);
      const requestedId = Number(data.userId || 0);
      const row = profiles.find(item => !requestedId || Number(item.id) === requestedId);
      if (!row) return NextResponse.json({ error: 'This saved login is no longer available.' }, { status: 401 });
      const session = await createSession(Number(row.id));
      const user = await dbGet<any>('SELECT * FROM users WHERE id=?', [row.id]);
      const response = NextResponse.json({ ok: true, user: userOutput(user) }, { headers: { 'Set-Cookie': sessionCookie(session), 'Cache-Control': 'no-store' } });
      response.headers.append('Set-Cookie', await refreshCookieForUser(Number(row.id), request));
      response.headers.append('Set-Cookie', expiredDevLoggedOutCookie());
      return response;
    }

    const user = authRequired(await currentUser(request));
    if (action === 'remove') {
      const response = NextResponse.json({ ok: true });
      response.headers.append('Set-Cookie', trustedCookie([], 0));
      response.headers.append('Set-Cookie', `${LEGACY_TRUSTED_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`);
      return response;
    }
    return NextResponse.json({ ok: true }, { headers: { 'Set-Cookie': await addTrustedDevice(user.id, request), 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
