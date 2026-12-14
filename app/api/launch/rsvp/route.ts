import { NextResponse } from 'next/server';
import { currentUser, now } from '@/lib/auth';
import { dbRun } from '@/lib/db';
import { authRequired, bool, handleError, readJson } from '@/lib/http';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const data = await readJson(request);
    const user = authRequired(await currentUser(request));
    const active = bool(data.active, 'active');
    if (active) await dbRun('INSERT INTO launch_rsvps(user_id,created) VALUES(?,?) ON CONFLICT(user_id) DO NOTHING', [user.id, now()]);
    else await dbRun('DELETE FROM launch_rsvps WHERE user_id=?', [user.id]);
    return NextResponse.json({ active });
  } catch (error) {
    return handleError(error);
  }
}
