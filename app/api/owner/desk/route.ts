import { NextResponse } from 'next/server';
import { readDesk, setDeskStatus } from '@/lib/contact';
import { CONTACT_STATUSES, type ContactKind, type ContactStatus } from '@/lib/contact-types';
import { ApiError, handleError, readJson } from '@/lib/http';
import { ownerResponse, requireOwner } from '@/lib/live/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const isStatus = (value: unknown): value is ContactStatus => typeof value === 'string' && Object.hasOwn(CONTACT_STATUSES, value);

/** The Street Committee Desk: messages and leads sent from /support. */
export async function GET(request: Request) {
  try {
    const access = await requireOwner(request);
    if (!access.ok) return ownerResponse(access);
    const params = new URL(request.url).searchParams;
    const status = params.get('status');
    const kind = params.get('kind');
    const before = Number(params.get('before') || 0);
    if ((status && !isStatus(status)) || (kind && kind !== 'contact' && kind !== 'lead') || !Number.isSafeInteger(before) || before < 0) throw new ApiError('Unknown filter.', 400);
    return NextResponse.json(await readDesk(status as ContactStatus | null, kind as ContactKind | null, before), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleError(error); }
}

export async function PATCH(request: Request) {
  try {
    const access = await requireOwner(request);
    if (!access.ok) return ownerResponse(access);
    const { id, status } = await readJson(request);
    if (!Number.isSafeInteger(id) || !isStatus(status)) throw new ApiError('Choose New, Reviewing, Verified or Archived.', 400);
    await setDeskStatus(Number(id), status);
    return NextResponse.json({ ok: true });
  } catch (error) { return handleError(error); }
}
