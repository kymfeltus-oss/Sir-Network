import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { dbRun } from '@/lib/db';
import { authRequired, handleError, readJson, text } from '@/lib/http';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const data = await readJson(request);
    const user = authRequired(await currentUser(request));
    await dbRun('UPDATE users SET name=?,bio=?,interests=?,alerts=? WHERE id=?', [text(data.name, 'name', 80), text(data.bio, 'bio', 500, false), text(data.interests, 'interests', 300, false), data.alerts === true ? 1 : 0, user.id]);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleError(error);
  }
}
