import { NextResponse } from 'next/server';
import { deskFileLink } from '@/lib/contact';
import { handleError } from '@/lib/http';
import { platformResponse, requirePlatformAdmin } from '@/lib/platform-admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Opens a message's attachment. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const access = await requirePlatformAdmin(request);
    if (!access.ok) return platformResponse(access);
    return NextResponse.redirect(await deskFileLink(Number((await context.params).id)), { status: 302, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
  } catch (error) { return handleError(error); }
}
