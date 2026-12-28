import { NextResponse } from 'next/server';
import { ApiError, bool, handleError, readJson } from '@/lib/http';
import { setSuspended } from '@/lib/moderation';
import { platformResponse, requirePlatformAdmin } from '@/lib/platform-admin';

export const runtime = 'nodejs';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const access = await requirePlatformAdmin(request);
    if (!access.ok) return platformResponse(access);
    const userId = Number((await context.params).id);
    if (!Number.isSafeInteger(userId) || userId < 1) throw new ApiError('Account unavailable.', 404);
    const suspended = bool((await readJson(request)).suspended, 'suspended');
    await setSuspended(access.user, userId, suspended);
    return NextResponse.json({ suspended });
  } catch (error) { return handleError(error); }
}
