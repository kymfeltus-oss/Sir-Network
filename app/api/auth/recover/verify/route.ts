import { NextResponse } from 'next/server';
import { ApiError, handleError, readJson, text } from '@/lib/http';
import { verifyRecoveryCode } from '@/lib/signup';
import { enforceAuthRateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const data = await readJson(request);
    const draftId = text(data.draftId, 'draftId', 80);
    const code = text(data.code, 'code', 6);
    if (!/^\d{6}$/.test(code)) throw new ApiError('Enter the 6 digit recovery code.', 400);
    enforceAuthRateLimit(request, 'recovery-verify', draftId, 5, 10 * 60 * 1000);
    return NextResponse.json(await verifyRecoveryCode(draftId, code), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
