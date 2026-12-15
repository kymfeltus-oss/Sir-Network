import { NextResponse } from 'next/server';
import { ensureLiveState, publicState } from '@/lib/live/state';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return NextResponse.json(publicState(await ensureLiveState()), { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ active: false, isLive: false, status: 'UNAVAILABLE', state: 'unavailable', source: 'unavailable', publishMode: 'none', playbackStatus: 'error', liveEventId: null, title: null, headliner: null }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
