import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { DatabaseUnavailableError } from '@/lib/db';
import { discoverFounder, discoverPollForViewer } from '@/lib/discover-poll';
import { handleError } from '@/lib/http';
import { publicDiscovery } from '@/lib/sir';

export const runtime = 'nodejs';

/** The poll and the founder's profile are optional: if either cannot be read, Discover still gets everything else. */
async function optional<T>(label: string, read: () => Promise<T>) {
  try {
    return await read();
  } catch (error) {
    console.error(`Discover ${label} unavailable:`, error instanceof Error ? error.message : error);
    return null;
  }
}

export async function GET(request: Request) {
  try {
    const scope = new URL(request.url).searchParams.get('scope') === 'following' ? 'following' : 'public';
    const user = await currentUser(request);
    const [discovery, poll, founder] = await Promise.all([publicDiscovery(user, scope), optional('poll', () => discoverPollForViewer(user)), optional('founder', discoverFounder)]);
    return NextResponse.json({ ...discovery, poll, founder });
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) return NextResponse.json({ broadcasts: [], stories: [], events: [], latest: [], channels: [], poll: null, founder: null });
    return handleError(error);
  }
}
