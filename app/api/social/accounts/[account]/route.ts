import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { dbGet } from '@/lib/db';
import { handleError, jsonError } from '@/lib/http';
import { socialAccountPayload } from '@/lib/sir';

export const runtime = 'nodejs';

// GET /api/social/accounts/{handle} (legacy social_account)
export async function GET(request: Request, context: { params: Promise<{ account: string }> }) {
  try {
    const { account } = await context.params;
    const viewer = await currentUser(request);
    const target = await dbGet('SELECT * FROM users WHERE LOWER(handle)=LOWER(?)', [account.slice(0, 60)]);
    if (!target) return jsonError('Account unavailable.', 404);
    return NextResponse.json(await socialAccountPayload(target, viewer));
  } catch (error) { return handleError(error); }
}
