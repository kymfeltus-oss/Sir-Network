import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { authRequired, handleError } from '@/lib/http';
import { getCoinCheckoutStatus } from '@/lib/monetization/coins';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  try {
    const user = authRequired(await currentUser(request));
    const { sessionId } = await params;
    if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId) || sessionId.length > 200) return NextResponse.json({ detail: 'Invalid checkout session.' }, { status: 400 });
    return NextResponse.json(await getCoinCheckoutStatus(user, sessionId), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}

