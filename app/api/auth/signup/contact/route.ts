import { NextResponse } from 'next/server';
import { ensureDatabaseSchema } from '@/lib/db';
import { ApiError, handleError, readJson, text } from '@/lib/http';
import { contactConflict, normalizeSignupContact, startSignup, type SignupContactType } from '@/lib/signup';
import { enforceAuthRateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';

function contactType(value: string): SignupContactType {
  if (value !== 'email' && value !== 'phone') throw new ApiError('Choose email or mobile number.', 400);
  return value;
}

function conflictResponse(type: SignupContactType, contact: string) {
  const encoded = encodeURIComponent(contact);
  return {
    available: false,
    conflict: true,
    message: 'An account already uses that contact.',
    loginPath: `/account?mode=login&contactType=${type}&contact=${encoded}`,
    recoverPath: `/account?mode=recover&contactType=${type}&contact=${encoded}`
  };
}

export async function GET(request: Request) {
  try {
    await ensureDatabaseSchema();
    const params = new URL(request.url).searchParams;
    const type = contactType(params.get('type') || 'email');
    const normalized = normalizeSignupContact(type, params.get('value') || '');
    const conflict = await contactConflict(type, normalized);
    return NextResponse.json(conflict ? conflictResponse(type, normalized) : { available: true, contactType: type });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: Request) {
  try {
    const data = await readJson(request);
    const type = contactType(text(data.contactType, 'contactType', 10));
    const normalized = normalizeSignupContact(type, text(data.contact, 'contact', 254));
    enforceAuthRateLimit(request, 'signup-contact', normalized, 5, 10 * 60 * 1000);
    await ensureDatabaseSchema();
    if (await contactConflict(type, normalized)) return NextResponse.json(conflictResponse(type, normalized), { status: 409, headers: { 'Cache-Control': 'no-store' } });
    return NextResponse.json(await startSignup(type, normalized), { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
