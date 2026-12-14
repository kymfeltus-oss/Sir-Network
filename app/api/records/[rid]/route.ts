import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { handleError } from '@/lib/http';
import { deleteOwnedRecord, findRecord } from '@/lib/sir';

export const runtime = 'nodejs';

export async function GET(request: Request, context: { params: Promise<{ rid: string }> }) {
  try {
    const { rid } = await context.params;
    const record = await findRecord(Number(rid), await currentUser(request));
    if (!record) throw new Error('Content unavailable or restricted.');
    return NextResponse.json(record);
  } catch (error) { return handleError(error); }
}

export async function PUT(request: Request, context: { params: Promise<{ rid: string }> }) {
  const { rid } = await context.params;
  const { saveRecord } = await import('../route');
  return saveRecord(request, Number(rid));
}

export async function DELETE(request: Request, context: { params: Promise<{ rid: string }> }) {
  try {
    const { rid } = await context.params;
    const user = await currentUser(request);
    if (!user) throw new Error('Authentication required');
    return NextResponse.json(await deleteOwnedRecord(Number(rid), user));
  } catch (error) { return handleError(error); }
}
