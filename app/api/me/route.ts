import { NextResponse } from 'next/server';
import { currentUser, userOutput } from '@/lib/auth';
import { DatabaseUnavailableError } from '@/lib/db';
import { authRequired } from '@/lib/http';
import { capabilities, getBrandForUser, getChannelForUser } from '@/lib/sir';
import { isPlatformAdmin } from '@/lib/platform-admin';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const [channel, brand] = await Promise.all([getChannelForUser(user), getBrandForUser(user)]);
    return NextResponse.json({
      user: { ...userOutput(user), platform_admin: isPlatformAdmin(user) },
      channel: channel ? { ...channel } : null,
      brand: brand ? { ...brand } : null,
      onboarding_required: !user.onboarding_completed,
      capabilities: capabilities(user)
    });
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) {
      return NextResponse.json({ detail: 'Account service unavailable.' }, { status: 503 });
    }
    if (error instanceof Error && error.message === 'Authentication required') {
      return NextResponse.json({ detail: 'Sign in to continue.' }, { status: 401 });
    }
    throw error;
  }
}
