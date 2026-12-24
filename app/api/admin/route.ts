import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { DatabaseUnavailableError, dbAll, dbGet } from '@/lib/db';
import { handleError } from '@/lib/http';
import { countOpenReports } from '@/lib/moderation';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;

    const [users, channels, openReports, audit] = await Promise.all([
      dbGet<{ count: number }>("SELECT COUNT(*) AS count FROM users WHERE role<>'deleted'"),
      dbGet<{ count: number }>('SELECT COUNT(*) AS count FROM channels'),
      countOpenReports(),
      dbAll('SELECT * FROM audit ORDER BY id DESC LIMIT 100'),
    ]);

    return NextResponse.json({
      users: Number(users?.count || 0),
      channels: Number(channels?.count || 0),
      openReports,
      audit,
    });
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) return handleError(error);
    return handleError(error);
  }
}
