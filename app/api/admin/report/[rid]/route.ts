import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { ApiError, handleError, readJson } from '@/lib/http';
import { REPORT_TYPES, settleReport, type ReportType } from '@/lib/moderation';
import { platformResponse, requirePlatformAdmin } from '@/lib/platform-admin';

export const runtime = 'nodejs';

/** Settles a report: `remove` takes the content down, `dismiss` leaves it up. */
export async function POST(request: Request, context: { params: Promise<{ rid: string }> }) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;
    const reportId = Number((await context.params).rid);
    const data = await readJson(request);
    const type = (data.report_type ?? 'post') as ReportType;
    // `hide` is the older word for removing a post.
    const decision = data.decision === 'hide' ? 'remove' : data.decision;
    if (!Number.isSafeInteger(reportId) || reportId < 1 || !REPORT_TYPES.includes(type) || (decision !== 'remove' && decision !== 'dismiss')) throw new ApiError('Invalid moderation action.', 400);
    // A reported direct message is private correspondence.
    if (type === 'message') {
      const platform = await requirePlatformAdmin(request);
      if (!platform.ok) return platformResponse(platform);
    }
    await settleReport(access.user, type, reportId, decision);
    return NextResponse.json({ ok: true, decision });
  } catch (error) { return handleError(error); }
}
