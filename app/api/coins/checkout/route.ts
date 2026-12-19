import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { handleError, integer, readJson, text, authRequired } from '@/lib/http';
import { coinCheckoutReturnPath, createCoinCheckout } from '@/lib/monetization/coins';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const body = await readJson(request);
    const bundleId = text(body.bundleId, 'bundleId', 80);
    const broadcastId = body.broadcastId == null ? null : integer(body.broadcastId, 'broadcastId', 1, Number.MAX_SAFE_INTEGER);
    // Optional: the in-app page Stripe returns to (the live room passes /live/stream). Defaults to /wallet.
    const returnTo = coinCheckoutReturnPath(body.returnTo);
    return NextResponse.json(await createCoinCheckout(user, request, bundleId, broadcastId, returnTo), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}

