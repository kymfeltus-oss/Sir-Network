import { currentUser } from '@/lib/auth';
import { handleError } from '@/lib/http';
import { societyMediaForPost } from '@/lib/society';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ postId: string }> };
export async function GET(request: Request, context: Context) {
  try {
    const postId = Number((await context.params).postId);
    const media = await societyMediaForPost(request, await currentUser(request), postId);
    return new Response(Buffer.from(media.data), { headers: { 'Content-Type':media.mime, 'Content-Length':String(media.bytes), 'Cache-Control':'private, no-store' } });
  } catch (error) { return handleError(error); }
}
