import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { DatabaseUnavailableError } from '@/lib/db';
import { handleError } from '@/lib/http';
import { publicDiscovery } from '@/lib/sir';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const scope = new URL(request.url).searchParams.get('scope') === 'following' ? 'following' : 'public';
    return NextResponse.json(await publicDiscovery(await currentUser(request), scope));
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) return NextResponse.json({ broadcasts: [], stories: [], events: [], latest: [], channels: [] });
    return handleError(error);
  }
}
