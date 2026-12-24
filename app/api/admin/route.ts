import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { DatabaseUnavailableError, dbAll, dbGet } from '@/lib/db';
import { handleError } from '@/lib/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;

    const [users, channels, reports, messageReports, audit] = await Promise.all([
      dbGet<{ count: number }>("SELECT COUNT(*) AS count FROM users WHERE role<>'deleted'"),
      dbGet<{ count: number }>('SELECT COUNT(*) AS count FROM channels'),
      dbAll(
        'SELECT p.*,r.title FROM reports p JOIN records r ON r.id=p.record_id ORDER BY p.id DESC LIMIT 100',
      ),
      dbAll(
        'SELECT mr.*,m.sender,m.recipient,m.body,m.created AS message_created FROM message_reports mr JOIN direct_messages m ON m.id=mr.message_id ORDER BY mr.id DESC LIMIT 100',
      ),
      dbAll('SELECT * FROM audit ORDER BY id DESC LIMIT 100'),
    ]);

    return NextResponse.json({
      users: Number(users?.count || 0),
      channels: Number(channels?.count || 0),
      reports,
      messageReports,
      audit,
    });
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) return handleError(error);
    return handleError(error);
  }
}
