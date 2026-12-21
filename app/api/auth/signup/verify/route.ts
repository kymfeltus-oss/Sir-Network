import { NextResponse } from 'next/server';
import { ApiError, handleError, readJson, text } from '@/lib/http';
import { verifySignupCode } from '@/lib/signup';
import { enforceAuthRateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const data = await readJson(request);
    const draftId = text(data.draftId, 'draftId', 80);
    const code = text(data.code, 'code', 6);
    enforceAuthRateLimit(request, 'signup-verify', draftId, 5, 10 * 60 * 1000);
    if (!/^\d{6}$/.test(code)) throw new ApiError('Enter the 6 digit confirmation code.', 400);
    return NextResponse.json(await verifySignupCode(draftId, code), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
