import { NextResponse } from 'next/server';

export const runtime = 'nodejs';

export async function GET() {
  return NextResponse.json({ mode: 'standby', active: false, status: 'STANDBY', title: 'The live room is standing by.', playback_url: '', poster_url: '', record_id: null, owner_name: 'SIR. NETWORK' });
}
