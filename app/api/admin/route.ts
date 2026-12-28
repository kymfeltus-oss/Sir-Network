import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { auditLog } from '@/lib/audit-log';
import { DatabaseUnavailableError, dbGet } from '@/lib/db';
import { handleError } from '@/lib/http';
import { countOpenReports } from '@/lib/moderation';
import { platformStatus } from '@/lib/platform-admin';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;

    // Totals for every administrator. The audit log is the Platform Administrator's alone.
    const platform = await platformStatus(request, access.user);
    const verified = platform === 'verified';
    const [users, channels, openReports] = await Promise.all([
      dbGet<{ count: number }>("SELECT COUNT(*) AS count FROM users WHERE role<>'deleted'"),
      dbGet<{ count: number }>('SELECT COUNT(*) AS count FROM channels'),
      countOpenReports(verified),
    ]);
    const log = verified ? await auditLog() : null;

    return NextResponse.json({
      users: Number(users?.count || 0),
      channels: Number(channels?.count || 0),
      openReports,
      platform,
      ...log,
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) return handleError(error);
    return handleError(error);
  }
}
