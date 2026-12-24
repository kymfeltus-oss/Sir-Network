import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { isAnonymousLead, submitContact } from '@/lib/contact';
import { handleError, readJson } from '@/lib/http';
import { enforcePrivateRateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';

/** The contact form and tip line on /support. Open to everyone, signed in or not. */
export async function POST(request: Request) {
  try {
    enforcePrivateRateLimit(request, 'contact', 5);
    const data = await readJson(request);
    // People never see this field. A bot that fills it in is told it worked, and nothing is stored.
    if (data.company) return NextResponse.json({ ok: true }, { status: 201 });
    // For an anonymous lead the session is not even looked up.
    const user = isAnonymousLead(data) ? null : await currentUser(request);
    await submitContact(data, user ? Number(user.id) : null);
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) { return handleError(error); }
}
