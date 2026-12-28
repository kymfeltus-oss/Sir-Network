import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { authRequired, bool, handleError, readJson } from '@/lib/http';
import { setWelcomePost } from '@/lib/welcome-post';

export const runtime = 'nodejs';

/** Pins or unpins Sir William's welcome post: { id, pinned }. Its text is edited like any post, at /api/social/posts/[rid]. */
export async function POST(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const data = await readJson(request);
    return NextResponse.json(await setWelcomePost(user, data.id, bool(data.pinned, 'pinned')), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleError(error); }
}
