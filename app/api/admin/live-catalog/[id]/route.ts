import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { handleError, readJson } from '@/lib/http';
import { deleteLiveCatalogVideo, updateLiveCatalogVideo } from '@/lib/live/catalog';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function idFrom(value: string) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new Error('Invalid catalog video ID.');
  return id;
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;
    const { id } = await context.params;
    return NextResponse.json({ item: await updateLiveCatalogVideo(idFrom(id), await readJson(request)) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;
    const { id } = await context.params;
    return NextResponse.json(await deleteLiveCatalogVideo(idFrom(id)), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
