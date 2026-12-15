import { NextResponse } from 'next/server';
import { currentUser, now } from '@/lib/auth';
import { dbRun } from '@/lib/db';
import { authRequired, handleError } from '@/lib/http';
import { createMedia } from '@/lib/social';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) throw new Error('Multipart image upload required');
    if (file.size > 2_500_000) throw new Error('Avatar must be 2.5 MB or smaller.');
    if (file.size > 2_500_000 || !/^image\/(png|jpe?g|webp)$/.test(file.type || '')) throw new Error('Avatar must be PNG, JPG, or WEBP and 2.5 MB or smaller.');
    const media = await createMedia(user, file);
    const avatarUrl = media.url;
    await dbRun('UPDATE users SET avatar_url=? WHERE id=?', [avatarUrl, user.id]);
    await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [user.id, 'onboarding.avatar', user.id, now()]);
    return NextResponse.json({ avatar_url: avatarUrl });
  } catch (error) { return handleError(error); }
}
