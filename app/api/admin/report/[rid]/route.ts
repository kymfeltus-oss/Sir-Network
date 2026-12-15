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
    if (data.report_type === 'message' && ['dismiss', 'remove'].includes(decision)) {
      const messageReport = await dbGet<{ message_id: number }>('SELECT message_id FROM message_reports WHERE id=?', [reportId]);
      if (!messageReport) throw new Error('Invalid moderation action.');
      if (decision === 'remove') await dbRun('UPDATE direct_messages SET removed=TRUE WHERE id=?', [messageReport.message_id]);
      await dbRun('UPDATE message_reports SET status=? WHERE id=?', [decision, reportId]);
      await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [access.user.id, `message_moderation.${decision}`, messageReport.message_id, now()]);
      return NextResponse.json({ ok: true, decision });
    }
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
