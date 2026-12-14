import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { DatabaseUnavailableError } from '@/lib/db';
import { handleError } from '@/lib/http';
import { findRecord } from '@/lib/sir';

export const runtime = 'nodejs';

export async function GET(request: Request, context: { params: Promise<{ rid: string }> }) {
  try {
    const { rid } = await context.params;
    const record = await findRecord(Number(rid), await currentUser(request));
    if (!record) throw new Error('Content unavailable or restricted.');
    return NextResponse.json(record);
  } catch (error) { if (error instanceof DatabaseUnavailableError) return NextResponse.json({ detail: 'Content unavailable or restricted.' }, { status: 404 }); return handleError(error); }
}

export async function PUT(request: Request, context: { params: Promise<{ rid: string }> }) {
  const { rid } = await context.params;
  const { saveRecord } = await import('../route');
  return saveRecord(request, Number(rid));
}
