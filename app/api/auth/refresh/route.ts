import { NextResponse } from 'next/server';
import { expiredRefreshCookie, refreshCookie, requestRefreshToken, sessionCookie, userOutput } from '@/lib/auth';
import { ApiError, handleError } from '@/lib/http';
import { rotateRefreshSessionWithRequest } from '@/lib/session-security';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const refreshToken = requestRefreshToken(request);
    if (!refreshToken) throw new ApiError('Your sign in has expired. Please sign in again.', 401);
    const result = await rotateRefreshSessionWithRequest(refreshToken, request);
    if (!result) {
      console.warn('[security-refresh]', JSON.stringify({ event: 'refresh_rejected', at: Date.now(), ip: request.headers.get('x-forwarded-for') || request.headers.get('x-real-ip') || 'unknown' }));
      const response = NextResponse.json({ detail: 'Your sign in has expired. Please sign in again.' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
      response.headers.append('Set-Cookie', expiredRefreshCookie());
      return response;
    }
    const response = NextResponse.json({ ok: true, user: userOutput(result.user) }, { headers: { 'Cache-Control': 'no-store', 'Set-Cookie': sessionCookie(result.accessToken) } });
    response.headers.append('Set-Cookie', refreshCookie(result.refreshToken));
    return response;
  } catch (error) {
    return handleError(error);
  }
}
