import { NextResponse } from 'next/server';
import { handleError } from '@/lib/http';
import { listLiveCatalogVideos } from '@/lib/live/catalog';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return NextResponse.json({ items: await listLiveCatalogVideos({ includeDrafts: false }) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
