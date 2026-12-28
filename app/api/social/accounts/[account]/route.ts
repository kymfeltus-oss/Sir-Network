import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { handleError, jsonError } from '@/lib/http';
import { likesReceived, optional } from '@/lib/profile-header';
import { publicLook } from '@/lib/profile-look-store';
import { getProfileByHandle, isBlocked, socialHandleParam } from '@/lib/social';

export const runtime = 'nodejs';

// GET /api/social/accounts/{handle} (legacy social_account)
export async function GET(request: Request, context: { params: Promise<{ account: string }> }) {
  try {
    const { account } = await context.params;
    const viewer = await currentUser(request);
    const profile = await getProfileByHandle(socialHandleParam(account), viewer);
    if (!profile) return jsonError('Account unavailable.', 404);
    // Extras for the profile page. The Live room's profile card and messages read this address too, so an extra that fails
    // is left out and the profile still shows. Who may see what was decided above, and a failure there still fails.
    const [likes, look] = await Promise.all([
      // null while the visitor may not see the account's posts.
      profile.can_view ? optional('likes', () => likesReceived(profile.id)) : null,
      optional('banner', async () => publicLook({ id: profile.id, avatar_url: profile.avatar }, { blocked: await isBlocked(Number(viewer?.id || 0), profile.id), own: profile.is_me }))
    ]);
    return NextResponse.json({ ...profile, likes, look });
  } catch (error) { return handleError(error); }
}
