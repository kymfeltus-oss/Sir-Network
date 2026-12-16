import { NextResponse } from 'next/server';
import { handleError } from '@/lib/http';
import { listGiftCatalog } from '@/lib/monetization/catalog';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return NextResponse.json({ gifts: await listGiftCatalog() }, {
      headers: {
        'Cache-Control': 'public, max-age=30, stale-while-revalidate=30',
        'Vercel-CDN-Cache-Control': 'public, max-age=30, stale-while-revalidate=30',
      },
    });
  } catch (error) {
    return handleError(error);
  }
}

