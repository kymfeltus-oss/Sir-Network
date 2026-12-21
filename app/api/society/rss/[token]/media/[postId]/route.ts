import { handleError } from '@/lib/http';
import { rssMedia, societyMediaResponse } from '@/lib/society';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ token: string; postId: string }> };
export async function GET(request: Request, context: Context) {
  try {
    const { token, postId } = await context.params;
    const media = await rssMedia(token, Number(postId));
    return societyMediaResponse(request, media);
  } catch (error) { return handleError(error); }
}
