import { NextResponse } from 'next/server';
import { handleError, readJson, text } from '@/lib/http';
import { resetRecoveredPassword } from '@/lib/signup';
import { refreshCookieForUser } from '@/lib/session-security';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const data = await readJson(request);
    const result = await resetRecoveredPassword(text(data.draftId, 'draftId', 80), text(data.password, 'password', 128));
    const response = NextResponse.json({ user: result.user }, { headers: { 'Set-Cookie': result.session, 'Cache-Control': 'no-store' } });
    response.headers.append('Set-Cookie', await refreshCookieForUser(Number(result.user?.id), request));
    return response;
  } catch (error) {
    return handleError(error);
  }
}
