import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/auth';

export const runtime = 'nodejs';

/**
 * /social/profile: your own profile. Signed in → /social/<your handle>; signed out → the usual sign-in page, back here
 * afterwards. Reads the session through currentUser() unchanged (the API route GET /api/social/profile is separate).
 */
export default async function OwnProfilePage() {
  const requestHeaders = new Headers(await headers());
  let handle = '';
  try {
    const user = await currentUser(new Request('http://localhost/social/profile', { headers: requestHeaders }));
    handle = String(user?.handle || '');
  } catch {
    handle = '';
  }
  if (!handle) redirect(`/account?mode=login&returnTo=${encodeURIComponent('/social/profile')}`);
  redirect(['post', 'profile'].includes(handle.toLowerCase()) ? `/social/@${handle}` : `/social/${encodeURIComponent(handle)}`);
}
