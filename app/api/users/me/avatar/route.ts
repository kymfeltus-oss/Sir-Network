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
    const filename = `user-${user.id}-${crypto.randomBytes(12).toString('hex')}.${extension}`;
    const relative = `/assets/avatars/${filename}`;
    const target = path.join(process.cwd(), 'public', 'assets', 'avatars', filename);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, Buffer.from(await file.arrayBuffer()), { flag: 'wx' });
    await dbRun('UPDATE users SET avatar_url=? WHERE id=?', [relative, user.id]);
    await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [user.id, 'onboarding.avatar', user.id, now()]);
    return NextResponse.json({ avatar_url: relative });
  } catch (error) { return handleError(error); }
}
