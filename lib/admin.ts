import { NextResponse } from 'next/server';
import { currentUser, type UserRow } from '@/lib/auth';

export type AdminAccess =
  | { user: UserRow }
  | { response: NextResponse };

export async function requireAdmin(request: Request): Promise<AdminAccess> {
  const user = await currentUser(request);
  if (!user) {
    return { response: NextResponse.json({ detail: 'Sign in to continue.' }, { status: 401 }) };
  }
  if (!Boolean(user.admin)) {
    return { response: NextResponse.json({ detail: 'Administrator access required.' }, { status: 403 }) };
  }
  return { user };
}
