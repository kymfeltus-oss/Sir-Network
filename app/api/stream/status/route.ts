import { NextResponse } from 'next/server';
import { DatabaseUnavailableError } from '@/lib/db';
import { currentUser } from '@/lib/auth';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try { await currentUser(request); } catch (error) { if (!(error instanceof DatabaseUnavailableError)) throw error; }
  return NextResponse.json({ active: false, status: 'STANDBY', state: 'idle', source: 'unconfigured', live_event_id: null, broadcast_id: null, society_id: null, required_tier: 1, title: 'Society Live', authorized: false });
}
