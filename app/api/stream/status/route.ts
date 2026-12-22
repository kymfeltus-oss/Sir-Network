import { NextResponse } from 'next/server';
import { endLapsedBrowserCameraBroadcast } from '@/lib/live/session';
import { ensureLiveState, publicState } from '@/lib/live/state';
import { societyLiveAccess, societyLockedBody } from '@/lib/live/society-gate';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    // A browser-camera broadcast whose camera page stopped renewing its lease is ended here, before it is reported.
    await endLapsedBrowserCameraBroadcast();
    const state = await ensureLiveState();
    const response = publicState(state);
    if (state.is_live) {
      const gate = await societyLiveAccess(request);
      if (!gate.allowed) {
        return NextResponse.json({ ...societyLockedBody(gate), isLive: true, active: true, status: 'LIVE' }, { headers: { 'Cache-Control': 'no-store' } });
      }
    }
    return NextResponse.json(response, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ active: false, isLive: false, status: 'UNAVAILABLE', state: 'unavailable', source: 'unavailable', publishMode: 'none', playbackStatus: 'error', liveEventId: null, title: null, headliner: null }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
