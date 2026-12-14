import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { DatabaseUnavailableError, dbGet, dbRun } from '@/lib/db';
import { handleError, readJson, text } from '@/lib/http';
import { now } from '@/lib/auth';

export const runtime = 'nodejs';

export async function POST(
  request: Request,
  context: { params: Promise<{ rid: string }> },
) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;

    const { rid } = await context.params;
    const reportId = Number(rid);
    if (!Number.isSafeInteger(reportId) || reportId < 1) {
      throw new Error('Invalid moderation action.');
    }

    const data = await readJson(request);
    const decision = text(data.decision, 'decision', 20);
    if (!['dismiss', 'hide'].includes(decision)) {
      throw new Error('Invalid moderation action.');
    }

    const report = await dbGet<{ record_id: number }>(
      'SELECT record_id FROM reports WHERE id=?',
      [reportId],
    );
    if (!report) throw new Error('Invalid moderation action.');

    if (decision === 'hide') {
      await dbRun('UPDATE records SET state=? WHERE id=?', ['hidden', report.record_id]);
    }
    await dbRun('UPDATE reports SET status=? WHERE id=?', [decision, reportId]);
    await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [
      access.user.id,
      `moderation.${decision}`,
      report.record_id,
      now(),
    ]);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) return handleError(error);
    return handleError(error);
  }
}
