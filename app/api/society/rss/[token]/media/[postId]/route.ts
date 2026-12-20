import { handleError } from '@/lib/http';
import { rssMedia } from '@/lib/society';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ token: string; postId: string }> };
export async function GET(_request: Request, context: Context) {
  try {
    const { token, postId } = await context.params;
    const media = await rssMedia(token, Number(postId));
    return new Response(Buffer.from(media.data), { headers: { 'Content-Type':media.mime, 'Content-Length':String(media.bytes), 'Cache-Control':'private, no-store' } });
  } catch (error) { return handleError(error); }
}
