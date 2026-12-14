import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { handleError, authRequired } from '@/lib/http';
import { deleteOwnedRecord } from '@/lib/sir';

export const runtime = 'nodejs';

// Backwards-compatible action used by the Social owner UI. It shares the
// transactional delete/archive policy with DELETE /api/social/posts/{rid}.
export async function POST(request: Request, context: { params: Promise<{ rid: string }> }) {
  try {
    const { rid } = await context.params;
    const user = authRequired(await currentUser(request));
    return NextResponse.json(await deleteOwnedRecord(Number(rid), user, 'post'));
  } catch (error) { return handleError(error); }
}
