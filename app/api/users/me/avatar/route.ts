import { NextResponse } from 'next/server';
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import crypto from 'node:crypto';
import { currentUser, now } from '@/lib/auth';
import { dbRun } from '@/lib/db';
import { authRequired, handleError } from '@/lib/http';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) throw new Error('Multipart image upload required');
    if (file.size > 2_500_000) throw new Error('Avatar must be 2.5 MB or smaller.');
    const type = (file.type || '').toLowerCase();
    const extension = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : type === 'image/jpeg' || type === 'image/jpg' ? 'jpg' : '';
    if (!extension) throw new Error('Avatar must be PNG, JPG, or WEBP.');
    const bytes = Buffer.from(await file.arrayBuffer());
    // Vercel's runtime filesystem is read-only. Keep local development on the
    // existing public-file path, but persist hosted onboarding avatars in the
    // Postgres user record until object storage is introduced.
    const avatarUrl = process.env.VERCEL === '1'
      ? `data:${type};base64,${bytes.toString('base64')}`
      : (() => {
          const filename = `user-${user.id}-${crypto.randomBytes(12).toString('hex')}.${extension}`;
          const relative = `/assets/avatars/${filename}`;
          const target = path.join(process.cwd(), 'public', 'assets', 'avatars', filename);
          return { filename, relative, target };
        })();
    if (typeof avatarUrl === 'string') {
      await dbRun('UPDATE users SET avatar_url=? WHERE id=?', [avatarUrl, user.id]);
    } else {
      await mkdir(path.dirname(avatarUrl.target), { recursive: true });
      await writeFile(avatarUrl.target, bytes, { flag: 'wx' });
      await dbRun('UPDATE users SET avatar_url=? WHERE id=?', [avatarUrl.relative, user.id]);
    }
    await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [user.id, 'onboarding.avatar', user.id, now()]);
    return NextResponse.json({ avatar_url: typeof avatarUrl === 'string' ? avatarUrl : avatarUrl.relative });
  } catch (error) { return handleError(error); }
}
