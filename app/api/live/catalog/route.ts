import { NextResponse } from 'next/server';
import { listLiveCatalogVideos } from '@/lib/live/catalog';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return NextResponse.json({ items: await listLiveCatalogVideos({ includeDrafts: false }) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    // Public route: database and driver messages (table names, SQL, connection details) stay in the server log.
    console.error('[live-catalog] listing failed', error);
    return NextResponse.json({ error: 'The replay library is unavailable right now.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
