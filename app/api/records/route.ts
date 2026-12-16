import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { handleError, pageParams } from '@/lib/http';
import { listRecords } from '@/lib/sir';
import { saveRecord } from '@/lib/record-api';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const { before, limit } = pageParams(request);
    return NextResponse.json(await listRecords(await currentUser(request), {
      kind: params.get('kind') || undefined,
      scope: params.get('scope') || 'public',
      q: params.get('q') || '',
      channelId: Number(params.get('channel_id') || 0) || undefined,
      before,
      limit
    }));
  } catch (error) { return handleError(error); }
}

export async function POST(request: Request) {
  return saveRecord(request);
}
