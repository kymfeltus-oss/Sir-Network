import { NextResponse } from 'next/server';
import { handleError, integer, readJson, text } from '@/lib/http';
import { ownerResponse, requireOwner } from '@/lib/live/auth';
import { checkStripeConnection, coinSalesOverview, releaseWalletHold } from '@/lib/monetization/coins';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Coin sales for the Production Cockpit. `?check=stripe` also asks Stripe whether the key works (nothing is created). */
export async function GET(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  try {
    const overview = await coinSalesOverview(request);
    const check = new URL(request.url).searchParams.get('check') === 'stripe' ? await checkStripeConnection() : undefined;
    return NextResponse.json({ ...overview, check }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}

/** Owner decisions on coin sales. `release-hold` lets a wallet that was put on hold after a refund buy and spend again. */
export async function POST(request: Request) {
  const auth = await requireOwner(request);
  if (!auth.ok) return ownerResponse(auth);
  try {
    const body = await readJson(request);
    const action = text(body.action, 'action', 40);
    if (action !== 'release-hold') return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
    return NextResponse.json(await releaseWalletHold(integer(body.userId, 'userId', 1, Number.MAX_SAFE_INTEGER)), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
