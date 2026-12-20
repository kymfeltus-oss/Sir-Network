import { NextResponse } from 'next/server';
import { handleError } from '@/lib/http';
import { coinPurchasesEnabled, coinTestMode } from '@/lib/monetization/config';
import { listCoinBundles } from '@/lib/monetization/coins';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return NextResponse.json({ bundles: await listCoinBundles(), purchasesEnabled: coinPurchasesEnabled(), testMode: coinTestMode() }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}

