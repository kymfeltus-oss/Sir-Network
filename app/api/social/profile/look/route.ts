import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { dbGet } from '@/lib/db';
import { ApiError, authRequired, handleError, readJson } from '@/lib/http';
import { hideCover, publicLook, saveLookChoices, setProfilePicture, showCover, usePictureAsCover } from '@/lib/profile-look-store';

export const runtime = 'nodejs';

/* The signed-in member's own banner: { choices, picture?, cover?, show_cover? }. No request can name another account.
   Photos are uploaded at /api/users/me/avatar; here one can only be removed (null), or the profile picture used as the
   cover ('picture'), which visitors see only with `show_cover: true`. On its own, `show_cover` shows visitors the cover
   the member already has, and must name that cover, or hides it (false) without deleting it. */
export async function PUT(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const data = await readJson(request);
    if (Object.keys(data).some(key => !['choices', 'picture', 'cover', 'show_cover'].includes(key))) throw new ApiError('The request has a field that is not accepted.', 400);
    if ((data.picture !== undefined && data.picture !== null) || (data.cover !== undefined && data.cover !== null && data.cover !== 'picture')) throw new ApiError('Upload the photo first.', 400);
    const show = data.show_cover;
    if (show !== undefined && (data.cover === 'picture' ? typeof show !== 'boolean' : data.cover === null || (show !== false && typeof show !== 'string'))) throw new ApiError('The cover to show is not valid.', 400);
    if (typeof show === 'string') await showCover(user, show);
    if (show === false && data.cover === undefined) await hideCover(Number(user.id));
    // First, so that a picture being removed can still be used as the cover.
    if (data.cover === 'picture') await usePictureAsCover(user, show === true);
    if (data.cover === null) await setProfilePicture(user, 'cover', '');
    if (data.picture === null) await setProfilePicture(user, 'avatar', '');
    if (data.choices !== undefined) await saveLookChoices(user, data.choices);
    const row = await dbGet('SELECT id,avatar_url FROM users WHERE id=?', [user.id]);
    return NextResponse.json({ avatar: String(row!.avatar_url || ''), look: await publicLook(row as { id: number; avatar_url: string }, { own: true }) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleError(error); }
}
