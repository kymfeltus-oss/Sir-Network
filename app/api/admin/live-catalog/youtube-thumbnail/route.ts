import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { findYoutubeThumbnail } from '@/lib/live/catalog';
import { ApiError, handleError } from '@/lib/http';
import { INVALID_YOUTUBE_URL_MESSAGE, isYoutubeVideoId } from '@/lib/live/youtube';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET ?id=VIDEO_ID: the best thumbnail YouTube actually has for the video (maxresdefault, then sddefault, then
 * hqdefault). Read-only. The sizes are checked here rather than in the browser, so the admin page never asks
 * for an image that does not exist.
 */
export async function GET(request: Request) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;
    const id = new URL(request.url).searchParams.get('id');
    if (!isYoutubeVideoId(id)) throw new ApiError(INVALID_YOUTUBE_URL_MESSAGE, 400);
    return NextResponse.json(await findYoutubeThumbnail(id), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleError(error);
  }
}
