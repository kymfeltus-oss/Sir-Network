import { NextResponse } from 'next/server';
import { deleteSession, expiredSessionCookie } from '@/lib/auth';
import { DatabaseUnavailableError } from '@/lib/db';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    await deleteSession(request);
  } catch (error) {
    if (!(error instanceof DatabaseUnavailableError)) throw error;
  }
  return NextResponse.json({ ok: true }, { headers: { 'Set-Cookie': expiredSessionCookie() } });
}
