import { NextResponse } from 'next/server';
import { handleError } from '@/lib/http';
import { coinSalesSetupHere } from '@/lib/monetization/config';
import { listCoinBundles } from '@/lib/monetization/coins';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const bundles = await listCoinBundles();
    const setup = await coinSalesSetupHere();
    return NextResponse.json({ bundles, purchasesEnabled: setup.enabled, testMode: setup.enabled && setup.mode === 'test' }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}

