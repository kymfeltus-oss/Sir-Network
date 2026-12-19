import { dbBool, dbGet, ensureDatabaseSchema, type DbRow } from '@/lib/db';
import { ApiError } from '@/lib/http';
import { catalogMediaIdFromUrl, catalogMediaUrl } from './catalog-media-url';

export { adminCatalogMediaUrl, catalogMediaIdFromUrl, catalogMediaUrl } from './catalog-media-url';

export type CatalogMediaRow = DbRow & { id: string; mime: string; bytes: number; data: Uint8Array };

export async function readCatalogMedia(id: string, publishedOnly: boolean) {
  if (!/^[a-zA-Z0-9_-]{20,80}$/.test(id)) throw new ApiError('Invalid catalog media reference.', 400);
  await ensureDatabaseSchema();
  if (publishedOnly) {
    const url = catalogMediaUrl(id);
    return dbGet<CatalogMediaRow>(
      'SELECT sm.id,sm.mime,sm.bytes,sm.data FROM social_media sm JOIN live_catalog_videos v ON (v.playback_url=? OR v.thumbnail_url=?) WHERE sm.id=? AND v.is_active=? AND v.archived=? LIMIT 1',
      [url, url, id, dbBool(true), dbBool(false)],
    );
  }
  return dbGet<CatalogMediaRow>('SELECT id,mime,bytes,data FROM social_media WHERE id=?', [id]);
}

export function catalogMediaResponse(request: Request, row: CatalogMediaRow) {
  const data = Buffer.from(row.data as Uint8Array);
  const headers = new Headers({
    'Content-Type': String(row.mime || 'application/octet-stream'),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=300',
  });
  const range = request.headers.get('range');
  if (!range) {
    headers.set('Content-Length', String(data.length));
    return new Response(data, { headers });
  }

  const match = range.match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (!match[1] && !match[2])) {
    headers.set('Content-Range', `bytes */${data.length}`);
    return new Response(null, { status: 416, headers });
  }
  const start = match[1] ? Number(match[1]) : Math.max(0, data.length - Number(match[2]));
  const end = match[2] ? Number(match[2]) : data.length - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= data.length || end < start) {
    headers.set('Content-Range', `bytes */${data.length}`);
    return new Response(null, { status: 416, headers });
  }
  const boundedEnd = Math.min(end, data.length - 1);
  const chunk = data.subarray(start, boundedEnd + 1);
  headers.set('Content-Length', String(chunk.length));
  headers.set('Content-Range', `bytes ${start}-${boundedEnd}/${data.length}`);
  return new Response(chunk, { status: 206, headers });
}
