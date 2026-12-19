import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { updateDiscoverPoll } from '@/lib/discover-poll';
import { ApiError, handleError, readJson } from '@/lib/http';
import { audit } from '@/lib/sir';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Edit a Discover poll's copy and options, activate or deactivate it, or select it for Discover. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;
    const { id } = await context.params;
    if (!/^\d+$/.test(id)) throw new ApiError('Poll unavailable.', 404);
    const body = await readJson(request);
    const item = await updateDiscoverPoll(Number(id), body);
    const action = body.active === true && Object.keys(body).length === 1 ? 'discover_poll.activate'
      : body.active === false && Object.keys(body).length === 1 ? 'discover_poll.deactivate'
        : body.selected === true && Object.keys(body).length === 1 ? 'discover_poll.select'
          : body.selected === false && Object.keys(body).length === 1 ? 'discover_poll.unselect'
            : 'discover_poll.update';
    await audit(access.user, action, item.id);
    return NextResponse.json({ item }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
