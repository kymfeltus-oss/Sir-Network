import { NextResponse } from 'next/server';
import { handleError, readJson, text } from '@/lib/http';
import { userOutput } from '@/lib/auth';
import { verifyEmailToken } from '@/lib/email-verification';
import { refreshCookieForUser } from '@/lib/session-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    const token = text(body.token, 'token', 120);
    const result = await verifyEmailToken(token);
    const response = NextResponse.json({ user: userOutput(result.user), verified: true }, { headers: { 'Set-Cookie': result.session, 'Cache-Control': 'no-store' } });
    response.headers.append('Set-Cookie', await refreshCookieForUser(Number(result.user.id), request));
    return response;
  } catch (error) {
    return handleError(error);
  }
}
