import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { ApiError, authRequired, handleError, readJson } from '@/lib/http';
import { isNativeAppShell, NATIVE_MEMBERSHIP_MESSAGE } from '@/lib/native-shell';
import { createSocietyCheckout } from '@/lib/society-stripe';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    // The iOS and Android apps sell nothing (Apple 3.1.1): their buttons are hidden, and this refuses the rest.
    if (isNativeAppShell(request)) throw new ApiError(NATIVE_MEMBERSHIP_MESSAGE, 403);
    const user = authRequired(await currentUser(request));
    return NextResponse.json(await createSocietyCheckout(user, request, await readJson(request)), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleError(error); }
}
