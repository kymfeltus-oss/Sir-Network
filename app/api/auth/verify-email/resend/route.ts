import { NextResponse } from 'next/server';
import { handleError, readJson, text } from '@/lib/http';
import { resendEmailVerification } from '@/lib/email-verification';
import { enforceAuthRateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    const email = text(body.email, 'email', 254).toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('Enter a valid email address.');
    enforceAuthRateLimit(request, 'email-verification-resend', email, 5, 60 * 60 * 1000);
    return NextResponse.json(await resendEmailVerification(email, request), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
