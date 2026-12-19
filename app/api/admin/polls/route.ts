import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { createDiscoverPoll, listDiscoverPolls } from '@/lib/discover-poll';
import { handleError, readJson } from '@/lib/http';
import { audit } from '@/lib/sir';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Discover polls, active and inactive, with their vote totals. */
export async function GET(request: Request) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;
    return NextResponse.json(await listDiscoverPolls(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: Request) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;
    const item = await createDiscoverPoll(await readJson(request));
    await audit(access.user, 'discover_poll.create', item.id);
    return NextResponse.json({ item }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
