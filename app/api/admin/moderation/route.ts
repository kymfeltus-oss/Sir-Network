import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { handleError } from '@/lib/http';
import { moderationQueue } from '@/lib/moderation';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;
    return NextResponse.json(await moderationQueue(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleError(error); }
}
