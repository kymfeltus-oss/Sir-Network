import { NextResponse } from 'next/server';
import { deleteSession, expiredRefreshCookie, expiredSessionCookie } from '@/lib/auth';
import { DatabaseUnavailableError } from '@/lib/db';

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
  if (!request.headers.get('accept')?.includes('application/json')) return NextResponse.redirect(new URL('/', request.url), { status: 303, headers });
  return NextResponse.json({ ok: true }, { headers });
}
