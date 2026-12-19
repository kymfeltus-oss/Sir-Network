import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { adminCatalogMediaUrl } from '@/lib/live/catalog-media';
import { normalizeCatalogSource } from '@/lib/live/catalog';
import { handleError, readJson } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;
    const body = await readJson(request);
    const source = normalizeCatalogSource({ source: body.source, sourceType: body.sourceType });
    return NextResponse.json({ ...source, previewUrl: adminCatalogMediaUrl(source.playbackUrl) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
