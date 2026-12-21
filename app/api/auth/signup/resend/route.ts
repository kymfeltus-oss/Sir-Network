import { NextResponse } from 'next/server';
import { handleError, readJson, text } from '@/lib/http';
import { resendSignupCode } from '@/lib/signup';
import { enforceAuthRateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const data = await readJson(request);
    const draftId = text(data.draftId, 'draftId', 80);
    enforceAuthRateLimit(request, 'signup-resend', draftId, 5, 10 * 60 * 1000);
    return NextResponse.json(await resendSignupCode(draftId), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
