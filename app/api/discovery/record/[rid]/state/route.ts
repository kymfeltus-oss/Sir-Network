import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { dbAll } from '@/lib/db';
import { handleError } from '@/lib/http';
import { findRecord } from '@/lib/sir';

export const runtime = 'nodejs';

export async function GET(request: Request, context: { params: Promise<{ rid: string }> }) {
  try {
    const { rid } = await context.params;
    const user = await currentUser(request);
    const record = await findRecord(Number(rid), user);
    if (!record) throw new Error('Content unavailable.');
    const actions = user ? await dbAll<{ kind: string }>('SELECT kind FROM actions WHERE user_id=? AND record_id=?', [user.id, Number(rid)]) : [];
    return NextResponse.json({ actions: actions.map(item => item.kind), rsvp_available: record.kind === 'event' && record.state === 'published' && !Number(record.extra?.amount_cents || 0) });
  } catch (error) { return handleError(error); }
}
