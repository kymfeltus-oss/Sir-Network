import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { authRequired, handleError, readJson } from '@/lib/http';
import { createSocietyCheckout } from '@/lib/society-stripe';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    return NextResponse.json(await createSocietyCheckout(user, request, await readJson(request)), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleError(error); }
}
