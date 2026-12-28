import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { handleError } from '@/lib/http';
import { moderationQueue } from '@/lib/moderation';
import { platformStatus } from '@/lib/platform-admin';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;
    return NextResponse.json(await moderationQueue(await platformStatus(request, access.user) === 'verified'), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleError(error); }
}
