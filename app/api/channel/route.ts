import { NextResponse } from 'next/server';
import { currentUser, now } from '@/lib/auth';
import { dbGet, dbRun } from '@/lib/db';
import { authRequired, handleError, readJson, text } from '@/lib/http';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const data = await readJson(request);
    const user = authRequired(await currentUser(request));
    const handle = text(data.handle, 'handle', 30).toLowerCase();
    const name = text(data.name, 'name', 100);
    const bio = text(data.bio, 'bio', 1000);
    const category = text(data.category, 'category', 60);
    if (!/^[a-z0-9_]{3,30}$/.test(handle)) throw new Error('Invalid channel handle.');
    const old = await dbGet('SELECT id FROM channels WHERE owner=?', [user.id]);
    if (old) await dbRun('UPDATE channels SET name=?,handle=?,bio=?,category=? WHERE owner=?', [name, handle, bio, category, user.id]);
    else await dbRun('INSERT INTO channels(owner,name,handle,bio,category,created) VALUES(?,?,?,?,?,?)', [user.id, name, handle, bio, category, now()]);
    await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [user.id, 'channel.save', null, now()]);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleError(error);
  }
}
