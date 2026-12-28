import { NextResponse } from 'next/server';
import { now } from '@/lib/auth';
import { dbRun } from '@/lib/db';
import { handleError, integer, readJson, text } from '@/lib/http';
import { checkStripeConnection, coinSalesOverview, releaseWalletHold } from '@/lib/monetization/coins';
import { platformResponse, requirePlatformAdmin } from '@/lib/platform-admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Coin sales, for the Platform Administrator only. `?check=stripe` also asks Stripe whether the key works (nothing is created). */
export async function GET(request: Request) {
  const auth = await requirePlatformAdmin(request);
  if (!auth.ok) return platformResponse(auth);
  try {
    const overview = await coinSalesOverview(request);
    const check = new URL(request.url).searchParams.get('check') === 'stripe' ? await checkStripeConnection() : undefined;
    return NextResponse.json({ ...overview, check }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}

/** The Platform Administrator's decisions on coin sales. `release-hold` lets a wallet that was put on hold after a refund buy and spend again. */
export async function POST(request: Request) {
  const auth = await requirePlatformAdmin(request);
  if (!auth.ok) return platformResponse(auth);
  try {
    const body = await readJson(request);
    const action = text(body.action, 'action', 40);
    if (action !== 'release-hold') return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
    const released = await releaseWalletHold(integer(body.userId, 'userId', 1, Number.MAX_SAFE_INTEGER));
    await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [auth.user.id, 'platform.wallet_release', released.userId, now()]);
    return NextResponse.json(released, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
