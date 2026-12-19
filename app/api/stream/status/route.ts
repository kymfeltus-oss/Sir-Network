import { NextResponse } from 'next/server';
import { endLapsedBrowserCameraBroadcast } from '@/lib/live/session';
import { ensureLiveState, publicState } from '@/lib/live/state';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    // A browser-camera broadcast whose camera page stopped renewing its lease is ended here, before it is reported.
    await endLapsedBrowserCameraBroadcast();
    return NextResponse.json(publicState(await ensureLiveState()), { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ active: false, isLive: false, status: 'UNAVAILABLE', state: 'unavailable', source: 'unavailable', publishMode: 'none', playbackStatus: 'error', liveEventId: null, title: null, headliner: null }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
