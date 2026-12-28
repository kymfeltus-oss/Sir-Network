import { NextResponse } from 'next/server';
import { handleError } from '@/lib/http';
import { ownerResponse, requireOwner } from '@/lib/live/auth';
import { businessAnalytics } from '@/lib/owner/analytics';
import { analyticsRange } from '@/lib/owner/analytics-report';
import { platformStatus } from '@/lib/platform-admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Audience totals for production accounts. Money is worked out and sent only for the Platform Administrator. `?range=7d|30d|90d|all`. Read-only. */
export async function GET(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  const range = analyticsRange(new URL(request.url).searchParams.get('range') ?? '30d');
  if (!range) return NextResponse.json({ error: 'range must be 7d, 30d, 90d or all.' }, { status: 400 });
  try {
    const platform = await platformStatus(request, auth.user);
    return NextResponse.json({ ...await businessAnalytics(range.key, platform === 'verified'), platform }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
