import { NextResponse } from 'next/server';
import { createSession, hashPassword, isReservedHandle, now, userOutput } from '@/lib/auth';
import { ensureDatabaseSchema, dbGet, dbRun } from '@/lib/db';
import { handleError, readJson, text } from '@/lib/http';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const data = await readJson(request);
    const email = text(data.email, 'email', 254).toLowerCase();
    const handle = text(data.handle, 'handle', 30).toLowerCase();
    const name = text(data.name, 'name', 80);
    const password = text(data.password, 'password', 128);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[a-z0-9_]{3,30}$/.test(handle) || password.length < 12) {
      throw new Error('Valid email, handle (3–30 letters/numbers/underscore) and 12-character password required.');
    }
    if (isReservedHandle(handle)) throw new Error('That handle is reserved. Choose another handle.');
    await ensureDatabaseSchema();
    if (await dbGet('SELECT 1 AS ok FROM users WHERE email=? OR handle=?', [email, handle])) throw new Error('Email or username already registered.');
    await dbRun('INSERT INTO users(email,handle,name,password,created) VALUES(?,?,?,?,?)', [email, handle, name, hashPassword(password), now()]);
    const user = await dbGet<any>('SELECT * FROM users WHERE email=?', [email]);
    if (!user) throw new Error('Registration could not be completed.');
    const session = await createSession(Number(user.id));
    return NextResponse.json(userOutput(user), { status: 201, headers: { 'Set-Cookie': `${sessionCookie(session)}` } });
  } catch (error) {
    return handleError(error);
  }
}

function sessionCookie(token: string) {
  const secure = process.env.SIR_SECURE_COOKIE === '1' || process.env.VERCEL === '1';
  return `sir_session=${encodeURIComponent(token)}; Path=/; Max-Age=604800; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}
