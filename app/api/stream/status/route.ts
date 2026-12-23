import { NextResponse } from 'next/server';
import { EMPTY_LIVE_GAME } from '@/lib/live/goal';
import { readActiveLiveGame } from '@/lib/live/goal-store';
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
    // The goal and likes are secondary: a failed read leaves them empty rather than reporting the stream as down.
    const game = state.is_live ? await readActiveLiveGame().catch(() => EMPTY_LIVE_GAME) : EMPTY_LIVE_GAME;
    return NextResponse.json({ ...response, game }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ active: false, isLive: false, status: 'UNAVAILABLE', state: 'unavailable', source: 'unavailable', publishMode: 'none', playbackStatus: 'error', liveEventId: null, title: null, headliner: null }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
