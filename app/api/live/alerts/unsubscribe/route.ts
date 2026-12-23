import { NextResponse } from 'next/server';
import { handleError } from '@/lib/http';
import { removeLiveAlert } from '@/lib/live/alerts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/* POST ?token=…: takes an address off the live alert list. Used by the page the email links to (/live/alerts) and by
   mail apps' own unsubscribe button (RFC 8058). There is no GET: link scanners open links, and must not unsubscribe. */
export async function POST(request: Request) {
  try {
    await removeLiveAlert(new URL(request.url).searchParams.get('token'));
    return NextResponse.json({ subscribed: false }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleError(error); }
}
