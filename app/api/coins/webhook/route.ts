import { NextResponse } from 'next/server';
import { handleError } from '@/lib/http';
import { handleStripeCoinWebhook } from '@/lib/monetization/coins';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    return NextResponse.json({ ok: true, ...(await handleStripeCoinWebhook(request)) });
  } catch (error) {
    return handleError(error);
  }
}

