import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { dbAll, type DbRow } from '@/lib/db';
import { authRequired, handleError } from '@/lib/http';

export const runtime = 'nodejs';

/** The accounts the signed-in member has blocked, for the Unblock list in settings. */
export async function GET(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const rows = await dbAll<DbRow>('SELECT u.id,u.handle,u.name FROM blocks b JOIN users u ON u.id=b.blocked_id WHERE b.user_id=? ORDER BY LOWER(u.handle)', [user.id]);
    return NextResponse.json({ items: rows.map(row => ({ id: Number(row.id), handle: String(row.handle), name: String(row.name) })) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleError(error); }
}
