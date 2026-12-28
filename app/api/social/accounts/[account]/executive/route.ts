import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { publicExecutiveProfile } from '@/lib/executive/profile';
import { handleError, jsonError } from '@/lib/http';
import { socialHandleParam } from '@/lib/social';

export const runtime = 'nodejs';

/* The published executive profile of an account, or { executive: null } when its profile is the standard one. */
export async function GET(request: Request, context: { params: Promise<{ account: string }> }) {
  try {
    const { account } = await context.params;
    const profile = await publicExecutiveProfile(socialHandleParam(account), await currentUser(request));
    return profile ? NextResponse.json(profile, { headers: { 'Cache-Control': 'no-store' } }) : jsonError('Account unavailable.', 404);
  } catch (error) { return handleError(error); }
}
