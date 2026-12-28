import { NextResponse } from 'next/server';
import { handleError } from '@/lib/http';
import { ownerResponse, requireOwner } from '@/lib/live/auth';
import { liveEarningsSummary, liveMonetizationEarnings } from '@/lib/monetization/gifts';
import { platformStatus } from '@/lib/platform-admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  try {
    // The host's earnings are money: anyone else sees only their own.
    const verified = await platformStatus(request, auth.user) === 'verified';
    return NextResponse.json(await (verified ? liveEarningsSummary : liveMonetizationEarnings)(auth.user.id), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
