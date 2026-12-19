import { NextResponse } from 'next/server';
import { catalogMediaResponse, readCatalogMedia } from '@/lib/live/catalog-media';
import { handleError } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const row = await readCatalogMedia((await context.params).id, true);
    if (!row) return NextResponse.json({ error: 'Catalog media unavailable.' }, { status: 404 });
    return catalogMediaResponse(request, row);
  } catch (error) {
    return handleError(error);
  }
}
