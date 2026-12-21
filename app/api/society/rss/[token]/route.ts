import { handleError } from '@/lib/http';
import { rssAudioPosts } from '@/lib/society';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ token: string }> };
function xml(value: string) { return value.replace(/[<>&'\"]/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;',"'":'&apos;','\"':'&quot;'}[c] || c)); }
export async function GET(request: Request, context: Context) {
  try {
    const { token } = await context.params;
    const feed = await rssAudioPosts(token);
    const origin = new URL(request.url).origin;
    const items = feed.posts.map(post => `\n<item><title>${xml(post.title)}</title><description>${xml(post.description)}</description><guid isPermaLink="false">sir-society-${post.id}</guid><pubDate>${new Date(post.created * 1000).toUTCString()}</pubDate><enclosure url="${origin}/api/society/rss/${encodeURIComponent(token)}/media/${post.id}" length="${post.bytes}" type="${xml(post.mime)}" /></item>`).join('');
    const body = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>SIR. Society Private Audio</title><link>${origin}/society</link><description>Private audio for active Socialites.</description>${items}</channel></rss>`;
    return new Response(body, { headers: { 'Content-Type':'application/rss+xml; charset=utf-8', 'Cache-Control':'private, no-store' } });
  } catch (error) { return handleError(error); }
}
