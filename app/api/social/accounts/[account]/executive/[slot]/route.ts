import { currentUser } from '@/lib/auth';
import { EXECUTIVE_SLOTS, publicExecutiveMedia, type ExecutiveSlot } from '@/lib/executive/profile';
import { handleError, jsonError } from '@/lib/http';
import { catalogMediaResponse } from '@/lib/live/catalog-media';
import { socialHandleParam } from '@/lib/social';

export const runtime = 'nodejs';

/* The published portrait, signature, banner or greeting. Checked on every request, so it closes as soon as the profile does. */
export async function GET(request: Request, context: { params: Promise<{ account: string; slot: string }> }) {
  try {
    const { account, slot } = await context.params;
    if (!EXECUTIVE_SLOTS.includes(slot as ExecutiveSlot)) return jsonError('Media unavailable.', 404);
    const media = await publicExecutiveMedia(socialHandleParam(account), slot as ExecutiveSlot, await currentUser(request));
    if (media.link) return new Response(null, { status: 302, headers: { 'Cache-Control': 'private, no-store', Location: media.link } });
    const response = catalogMediaResponse(request, media.row!);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) { return handleError(error); }
}
