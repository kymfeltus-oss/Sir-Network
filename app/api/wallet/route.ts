import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { authRequired, handleError } from '@/lib/http';
import { walletForUser } from '@/lib/monetization/coins';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    return NextResponse.json(await walletForUser(authRequired(await currentUser(request))), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}

