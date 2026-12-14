import { NextResponse } from 'next/server';
import { createSession, userOutput, verifyPassword, sessionCookie } from '@/lib/auth';
import { dbGet } from '@/lib/db';
import { handleError, readJson, text } from '@/lib/http';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const data = await readJson(request);
    const email = text(data.email, 'email', 254).toLowerCase();
    const password = text(data.password, 'password', 128);
    const user = await dbGet<any>('SELECT * FROM users WHERE email=?', [email]);
    if (!user || !verifyPassword(password, String(user.password))) throw new Error('Invalid credentials.');
    const session = await createSession(Number(user.id));
    return NextResponse.json(userOutput(user), { headers: { 'Set-Cookie': sessionCookie(session) } });
  } catch (error) {
    return handleError(error);
  }
}
