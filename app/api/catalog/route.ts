import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { DatabaseUnavailableError } from '@/lib/db';
import { handleError } from '@/lib/http';
import { listRecords } from '@/lib/sir';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const view = url.searchParams.get('view') || 'all';
    const q = url.searchParams.get('q') || '';
    const before = Number(url.searchParams.get('before') || 0);
    if (!['all', 'watch', 'join', 'upcoming', 'replays', 'videos', 'following', 'saved'].includes(view)) throw new Error('Unknown catalog view.');
    const user = await currentUser(request);
    const result = await listRecords(user, { kind: 'live', scope: ['following', 'saved'].includes(view) ? view : 'public', q, before, limit: 24 });
    const items = result.items.filter(item => {
      const extra = item.extra || {};
      const source = String(extra.source || '');
      const format = String(extra.format || 'broadcast');
      if (view === 'watch') return Boolean(source);
      if (view === 'join') return format === 'broadcast' && Boolean(source);
      if (view === 'upcoming') return format === 'broadcast' && !source && Boolean(extra.schedule);
      if (view === 'replays') return format === 'replay';
      if (view === 'videos') return format === 'video';
      return true;
    });
    return NextResponse.json({ items, next: result.next });
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) return NextResponse.json({ items: [], next: null });
    return handleError(error);
  }
}
