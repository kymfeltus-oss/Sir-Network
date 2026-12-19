import { NextResponse } from 'next/server';
import { handleError } from '@/lib/http';
import { ownerResponse, requireOwner } from '@/lib/live/auth';
import { liveEarningsSummary } from '@/lib/monetization/gifts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  try {
    return NextResponse.json(await liveEarningsSummary(auth.user.id), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
