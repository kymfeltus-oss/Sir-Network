import { MAX_POSTS_PER_REPORT, recordContentViews } from '@/lib/live/audience';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const validId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

/** POST { posts?: number[], replay?: number }: views counted by lib/live/track-views.ts, sent in batches. No sign-in needed. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { posts?: unknown; replay?: unknown } | null;
  const posts = Array.isArray(body?.posts) ? [...new Set(body.posts.slice(0, MAX_POSTS_PER_REPORT).filter(validId))] : [];
  try {
    await recordContentViews(posts, validId(body?.replay) ? body.replay : null);
    return new Response(null, { status: 204 });
  } catch (error) {
    console.error('Views could not be recorded:', error instanceof Error ? error.message : error);
    return new Response(null, { status: 503 });
  }
}
