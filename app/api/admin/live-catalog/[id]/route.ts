import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { handleError, readJson } from '@/lib/http';
import { deleteLiveCatalogVideo, updateLiveCatalogVideo } from '@/lib/live/catalog';
import { audit } from '@/lib/sir';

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
    const body = await readJson(request);
    const item = await updateLiveCatalogVideo(idFrom(id), body, Number(access.user.id));
    const action = body.archived === true ? 'live_catalog.archive'
      : body.archived === false ? 'live_catalog.restore'
        : body.status === 'hidden' ? 'live_catalog.hide'
          : body.featured === true ? 'live_catalog.feature'
            : body.featured === false ? 'live_catalog.unfeature'
              : body.status === 'active' ? 'live_catalog.publish' : 'live_catalog.update';
    await audit(access.user, action, item.id);
    return NextResponse.json({ item }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;
    const { id } = await context.params;
    const result = await deleteLiveCatalogVideo(idFrom(id));
    await audit(access.user, 'live_catalog.delete', result.id);
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
