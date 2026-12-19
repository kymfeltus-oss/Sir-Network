import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { createMedia } from '@/lib/social';
import { catalogMediaUrl } from '@/lib/live/catalog-media';
import { audit } from '@/lib/sir';
import { ApiError, handleError } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const VIDEO_TYPES = new Set(['video/mp4', 'video/webm']);
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

export async function POST(request: Request) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;
    const form = await request.formData();
    const file = form.get('file');
    const kind = form.get('kind');
    if (!(file instanceof File) || !file.size) throw new ApiError('A file is required.', 400);
    if (file.size > MAX_UPLOAD_BYTES) throw new ApiError('Uploads must be 25 MB or smaller.', 413);
    if (kind !== 'video' && kind !== 'thumbnail') throw new ApiError('Upload kind must be video or thumbnail.', 400);
    if (kind === 'video' && !VIDEO_TYPES.has(file.type)) throw new ApiError('Video uploads must be MP4 or WebM.', 415);
    if (kind === 'thumbnail' && !IMAGE_TYPES.has(file.type)) throw new ApiError('Thumbnail uploads must be PNG, JPG, or WEBP.', 415);
    const media = await createMedia(access.user, file);
    await audit(access.user, `live_catalog.${kind}_upload`);
    return NextResponse.json({ mediaId: media.id, url: catalogMediaUrl(media.id), mime: media.mime, bytes: media.bytes }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
