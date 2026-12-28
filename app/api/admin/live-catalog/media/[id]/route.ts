import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { catalogMediaResponse, readCatalogMedia } from '@/lib/live/catalog-media';
import { handleError } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;
    const row = await readCatalogMedia((await context.params).id, access.user);
    if (!row) return NextResponse.json({ error: 'Catalog media unavailable.' }, { status: 404 });
    const response = catalogMediaResponse(request, row);
    response.headers.set('Cache-Control', 'private, max-age=300');
    return response;
  } catch (error) {
    return handleError(error);
  }
}
