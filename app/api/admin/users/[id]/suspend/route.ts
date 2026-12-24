import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { ApiError, bool, handleError, readJson } from '@/lib/http';
import { setSuspended } from '@/lib/moderation';

export const runtime = 'nodejs';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;
    const userId = Number((await context.params).id);
    if (!Number.isSafeInteger(userId) || userId < 1) throw new ApiError('Account unavailable.', 404);
    const suspended = bool((await readJson(request)).suspended, 'suspended');
    await setSuspended(access.user, userId, suspended);
    return NextResponse.json({ suspended });
  } catch (error) { return handleError(error); }
}
