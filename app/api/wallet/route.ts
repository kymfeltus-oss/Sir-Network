import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { authRequired, handleError } from '@/lib/http';
import { walletForUser } from '@/lib/monetization/coins';
import { isPlatformAdmin } from '@/lib/platform-admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const { setup, ...wallet } = await walletForUser(user);
    // What coin sales still need is a payment setting.
    return NextResponse.json({ ...wallet, setup: isPlatformAdmin(user) ? setup : undefined }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}

