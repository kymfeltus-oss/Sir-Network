import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { handleError, jsonError } from '@/lib/http';
import { getProfileByHandle, socialHandleParam } from '@/lib/social';

export const runtime = 'nodejs';

// GET /api/social/accounts/{handle} (legacy social_account)
export async function GET(request: Request, context: { params: Promise<{ account: string }> }) {
  try {
    const { account } = await context.params;
    const viewer = await currentUser(request);
    const profile = await getProfileByHandle(socialHandleParam(account), viewer);
    if (!profile) return jsonError('Account unavailable.', 404);
    return NextResponse.json(profile);
  } catch (error) { return handleError(error); }
}
