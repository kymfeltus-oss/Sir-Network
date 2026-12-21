import { NextResponse } from 'next/server';
import { currentUser, now } from '@/lib/auth';
import { dbBool, dbRun } from '@/lib/db';
import { authRequired, handleError } from '@/lib/http';
import { createMedia } from '@/lib/social';
import { ensureIdentityUserForLegacy } from '@/lib/session-security';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const form = await request.formData();
    const file = form.get('file');
    const kind = form.get('kind') === 'cover' ? 'cover' : 'avatar';
    if (!(file instanceof File)) throw new Error('Multipart image upload required');
    if (file.size > 10_000_000) throw new Error('Image must be 10 MB or smaller.');
    if (file.size <= 0 || !/^image\/(png|jpe?g|webp)$/.test(file.type || '')) throw new Error('Image must be PNG, JPG, or WEBP and 10 MB or smaller.');
    const media = await createMedia(user, file);
    const imageUrl = media.url;
    const identity = await ensureIdentityUserForLegacy(Number(user.id));
    if (kind === 'avatar') await dbRun('UPDATE users SET avatar_url=? WHERE id=?', [imageUrl, user.id]);
    const existing = await dbRun(kind === 'avatar'
      ? 'UPDATE social_profiles SET avatar_url=?,updated_at=? WHERE user_id=?'
      : 'UPDATE social_profiles SET cover_url=?,updated_at=? WHERE user_id=?', [imageUrl, now() * 1000, identity.id]);
    const changed = Number((existing as { changes?: number; count?: number })?.changes ?? (existing as { count?: number })?.count ?? 0);
    if (!changed) await dbRun('INSERT INTO social_profiles(user_id,avatar_url,cover_url,bio,website_url,is_private,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(user_id) DO NOTHING', [identity.id, kind === 'avatar' ? imageUrl : String(user.avatar_url || ''), kind === 'cover' ? imageUrl : '', String(user.bio || ''), String(user.website_url || ''), dbBool(user.is_private), now() * 1000]);
    await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [user.id, `profile.${kind}`, user.id, now()]);
    return NextResponse.json({ [kind === 'cover' ? 'cover_url' : 'avatar_url']: imageUrl, media_id: media.id });
  } catch (error) { return handleError(error); }
}
