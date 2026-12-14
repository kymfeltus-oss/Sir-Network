import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { DatabaseUnavailableError } from '@/lib/db';
import { handleError } from '@/lib/http';
import { listChannels } from '@/lib/sir';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    return NextResponse.json(await listChannels(await currentUser(request), params.get('q') || '', params.get('scope') === 'following' ? 'following' : 'public', Number(params.get('limit') || 24), Number(params.get('before') || 0)));
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) return NextResponse.json({ items: [], next: null });
    return handleError(error);
  }
}
