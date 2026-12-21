import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { accountCenterPayload } from '@/lib/account-center';
import { authRequired, handleError } from '@/lib/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    return NextResponse.json(await accountCenterPayload(user, request), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
