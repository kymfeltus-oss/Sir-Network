import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { auditLog } from '@/lib/audit-log';
import { DatabaseUnavailableError, dbGet } from '@/lib/db';
import { handleError } from '@/lib/http';
import { countOpenReports } from '@/lib/moderation';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;

    const [users, channels, openReports] = await Promise.all([
      dbGet<{ count: number }>("SELECT COUNT(*) AS count FROM users WHERE role<>'deleted'"),
      dbGet<{ count: number }>('SELECT COUNT(*) AS count FROM channels'),
      countOpenReports(),
    ]);
    const { audit, memberActivity } = await auditLog();

    return NextResponse.json({
      users: Number(users?.count || 0),
      channels: Number(channels?.count || 0),
      openReports,
      audit,
      memberActivity,
    });
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) return handleError(error);
    return handleError(error);
  }
}
