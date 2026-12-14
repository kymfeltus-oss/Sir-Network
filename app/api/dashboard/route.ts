import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { DatabaseUnavailableError } from '@/lib/db';
import { authRequired, handleError } from '@/lib/http';
import { dashboardForUser } from '@/lib/sir';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try { return NextResponse.json(await dashboardForUser(authRequired(await currentUser(request)))); }
  catch (error) { if (error instanceof DatabaseUnavailableError) return NextResponse.json({ detail: error.message }, { status: 503 }); return handleError(error); }
}
