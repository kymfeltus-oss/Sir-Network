import { NextResponse } from 'next/server';
import { currentUser, userOutput, type UserRow } from '@/lib/auth';
import { DatabaseUnavailableError } from '@/lib/db';
import { capabilities, getBrandForUser, getChannelForUser } from '@/lib/sir';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  let user: UserRow | null = null;
  try {
    user = await currentUser(request);
  } catch (error) {
    if (!(error instanceof DatabaseUnavailableError)) throw error;
  }
  const [channel, brand] = user ? await Promise.all([getChannelForUser(user), getBrandForUser(user)]) : [null, null];
  return NextResponse.json({
    user: userOutput(user),
    channel: channel ? { ...channel } : null,
    brand: brand ? { ...brand } : null,
    onboarding_required: Boolean(user && !user.onboarding_completed),
    capabilities: capabilities(user)
  });
}
