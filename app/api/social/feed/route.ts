import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { DatabaseUnavailableError } from '@/lib/db';
import { handleError } from '@/lib/http';
import { listRecords } from '@/lib/sir';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const view = params.get('view') || 'all';
    const user = await currentUser(request);
    const result = await listRecords(user, { kind: 'post', scope: ['following', 'saved', 'mine'].includes(view) ? view : 'public', q: params.get('q') || '', before: Number(params.get('before') || 0), limit: Number(params.get('limit') || 24) });
    return NextResponse.json({ items: result.items.map(item => ({ ...item, social: { record_id: item.id, format: item.extra.format || 'text', media: item.extra.media || '', source: item.extra.source || '', viewed: false }, owner_avatar: '', owner_handle: '', state: item.state })), next: result.next });
  } catch (error) { if (error instanceof DatabaseUnavailableError) return NextResponse.json({ items: [], next: null }); return handleError(error); }
}
