import { NextResponse } from 'next/server';
import { dbGet } from '@/lib/db';
import { ApiError, handleError, readJson, text } from '@/lib/http';
import { maskSignupContact, normalizeSignupContact, startRecovery, type SignupContactType } from '@/lib/signup';
import { enforceAuthRateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';

function contactType(value: string): SignupContactType {
  if (value !== 'email' && value !== 'phone') throw new ApiError('Choose email or mobile number.', 400);
  return value;
}

function phoneCandidate(value: string) {
  const clean = value.replace(/[+().\s-]/g, '');
  return /^\d{8,15}$/.test(clean) ? `+${clean}` : '';
}

export async function POST(request: Request) {
  try {
    const data = await readJson(request);
    enforceAuthRateLimit(request, 'recovery-contact', typeof data.identifier === 'string' ? data.identifier : typeof data.contact === 'string' ? data.contact : 'unknown-account', 5, 10 * 60 * 1000);
    if (data.identifier !== undefined) {
      const identifier = text(data.identifier, 'identifier', 254).trim();
      const normalized = identifier.toLowerCase().replace(/^@/, '');
      const phone = phoneCandidate(identifier);
      const user = await dbGet<any>('SELECT u.* FROM users u LEFT JOIN identity_users iu ON iu.legacy_user_id=u.id WHERE LOWER(u.handle)=? OR LOWER(iu.username)=? OR LOWER(u.email)=? OR u.phone_number=? LIMIT 1', [normalized, normalized, normalized, phone || identifier]);
      if (!user) return NextResponse.json({ sent: true }, { headers: { 'Cache-Control': 'no-store' } });
      const options: Array<{ type: 'email' | 'phone'; masked: string }> = [];
      if (user.email && user.email_verified_at) options.push({ type: 'email', masked: maskSignupContact('email', String(user.email)) });
      if (user.phone_number && user.phone_verified_at) options.push({ type: 'phone', masked: maskSignupContact('phone', String(user.phone_number)) });
      const delivery = data.delivery === 'email' || data.delivery === 'phone' ? data.delivery : options.length === 1 ? options[0].type : '';
      if (!delivery) return NextResponse.json({ contactOptions: options }, { headers: { 'Cache-Control': 'no-store' } });
      const value = delivery === 'email' ? String(user.email) : String(user.phone_number);
      return NextResponse.json(await startRecovery(delivery, normalizeSignupContact(delivery, value)), { headers: { 'Cache-Control': 'no-store' } });
    }
    const type = contactType(text(data.contactType, 'contactType', 10));
    const contact = normalizeSignupContact(type, text(data.contact, 'contact', 254));
    return NextResponse.json(await startRecovery(type, contact), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
