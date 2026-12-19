import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { handleError, readJson } from '@/lib/http';
import { createLiveCatalogVideo, listLiveCatalogVideos } from '@/lib/live/catalog';
import { audit } from '@/lib/sir';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;
    return NextResponse.json({ items: await listLiveCatalogVideos({ includeDrafts: true }) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: Request) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;
    const item = await createLiveCatalogVideo({ ...(await readJson(request)), createdBy: access.user.id });
    await audit(access.user, 'live_catalog.create', item.id);
    return NextResponse.json({ item }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
