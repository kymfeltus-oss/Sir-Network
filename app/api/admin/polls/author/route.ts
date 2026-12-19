import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { findPollAuthor } from '@/lib/discover-poll';
import { handleError } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The existing account a poll would be posted as (?q= email or @handle), for the admin form. Never returns the email. */
export async function GET(request: Request) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;
    const author = await findPollAuthor(new URL(request.url).searchParams.get('q'));
    return NextResponse.json({ author }, { status: author ? 200 : 404, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
