import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { DatabaseUnavailableError } from '@/lib/db';
import { handleError } from '@/lib/http';
import { listChannels } from '@/lib/sir';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try { return NextResponse.json((await listChannels(await currentUser(request), new URL(request.url).searchParams.get('q') || '', 'public', 100)).items); }
  catch (error) { if (error instanceof DatabaseUnavailableError) return NextResponse.json([]); return handleError(error); }
}
