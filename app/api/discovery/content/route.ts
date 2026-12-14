import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { DatabaseUnavailableError } from '@/lib/db';
import { handleError } from '@/lib/http';
import { listRecords } from '@/lib/sir';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const user = await currentUser(request);
    return NextResponse.json(await listRecords(user, { kind: params.get('kind') || undefined, scope: params.get('scope') || 'public', q: params.get('q') || '', channelId: Number(params.get('channel_id') || 0) || undefined, before: Number(params.get('before') || 0), limit: Number(params.get('limit') || 24) }));
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) return NextResponse.json({ items: [], next: null });
    return handleError(error);
  }
}
