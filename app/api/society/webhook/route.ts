import { NextResponse } from 'next/server';
import { handleError } from '@/lib/http';
import { handleSocietyStripeWebhook } from '@/lib/society-stripe';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try { return NextResponse.json({ ok:true, ...(await handleSocietyStripeWebhook(request)) }); }
  catch (error) { return handleError(error); }
}
