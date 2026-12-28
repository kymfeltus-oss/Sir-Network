import { NextResponse } from 'next/server';
import { deleteSession, devAuthBypassConfigured, devLoggedOutCookie, expiredDevLoggedOutCookie, expiredRefreshCookie, expiredSessionCookie } from '@/lib/auth';
import { DatabaseUnavailableError } from '@/lib/db';
import { expiredPlatformAccessCookie } from '@/lib/platform-admin';
import { expiredTrustedDeviceCookies } from '@/lib/trusted-device';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    await deleteSession(request);
  } catch (error) {
    if (!(error instanceof DatabaseUnavailableError)) console.error('Logout session cleanup failed.', error);
  }
  const headers = new Headers();
  headers.append('Set-Cookie', expiredSessionCookie());
  headers.append('Set-Cookie', expiredRefreshCookie());
  headers.append('Set-Cookie', expiredPlatformAccessCookie());
  for (const cookie of expiredTrustedDeviceCookies()) headers.append('Set-Cookie', cookie);
  headers.append('Set-Cookie', devAuthBypassConfigured(request) ? devLoggedOutCookie() : expiredDevLoggedOutCookie());
  if (!request.headers.get('accept')?.includes('application/json')) return NextResponse.redirect(new URL('/account', request.url), { status: 303, headers });
  return NextResponse.json({ ok: true }, { headers });
}
