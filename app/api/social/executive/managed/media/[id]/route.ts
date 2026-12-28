import { currentUser } from '@/lib/auth';
import { managedMedia } from '@/lib/executive/manager';
import { authRequired, handleError } from '@/lib/http';
import { catalogMediaResponse } from '@/lib/live/catalog-media';

export const runtime = 'nodejs';

/* A file of the managed profile's draft, so whoever manages it sees what they are publishing. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const media = await managedMedia(authRequired(await currentUser(request)), id);
    if (media.link) return new Response(null, { status: 302, headers: { 'Cache-Control': 'private, no-store', Location: media.link } });
    const response = catalogMediaResponse(request, media.row!);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) { return handleError(error); }
}
