import { NextResponse } from 'next/server';
import { isReservedHandle } from '@/lib/auth';
import { dbGet, DatabaseUnavailableError } from '@/lib/db';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const username = new URL(request.url).searchParams.get('username')?.trim().toLowerCase() || '';
  const valid = /^[a-z0-9_]{3,30}$/.test(username);
  if (!valid) return NextResponse.json({ available: false });
  try { return NextResponse.json({ available: !isReservedHandle(username) && !(await dbGet('SELECT 1 AS ok FROM users WHERE handle=?', [username])) }); }
  catch (error) { if (error instanceof DatabaseUnavailableError) return NextResponse.json({ available: false, detail: error.message }, { status: 503 }); throw error; }
}
