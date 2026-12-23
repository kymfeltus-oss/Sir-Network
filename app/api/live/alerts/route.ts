import { after, NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { handleError, readJson } from '@/lib/http';
import { syncTextContacts } from '@/lib/live/alert-sender';
import { hasLiveAlert, saveLiveAlert } from '@/lib/live/alerts';
import { enforceAuthRateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

/* GET: whether the signed-in account already asked for live alerts (signed out is always false).
   POST { email?, phone? }: saves a signup; a visitor gives either or both, an account uses its own. The answer is the
   same for a new and an already saved contact, so it never tells a visitor who is on the list. */
export async function GET(request: Request) {
  try {
    const user = await currentUser(request);
    return NextResponse.json({ subscribed: user ? await hasLiveAlert(user) : false }, { headers: NO_STORE });
  } catch (error) { return handleError(error); }
}

export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    const user = await currentUser(request);
    enforceAuthRateLimit(request, 'live-alerts', user ? `user-${user.id}` : String(body.email || body.phone || ''), 20);
    await saveLiveAlert(user, body);
    after(() => syncTextContacts(Date.now() + 20_000).catch(() => undefined)); // Retried when a broadcast is announced.
    return NextResponse.json({ subscribed: true }, { headers: NO_STORE });
  } catch (error) { return handleError(error); }
}
