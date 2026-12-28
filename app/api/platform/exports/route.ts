import { NextResponse } from 'next/server';
import { now } from '@/lib/auth';
import { dbRun } from '@/lib/db';
import { ApiError, handleError, readJson } from '@/lib/http';
import { businessAnalytics } from '@/lib/owner/analytics';
import { analyticsRange } from '@/lib/owner/analytics-report';
import { platformResponse, requirePlatformAdmin } from '@/lib/platform-admin';
import { defaultSociety, listSocietyMembers } from '@/lib/society';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The data behind every file the platform exports. The browser makes the file, but only from what this hands over, and it is logged. */
export async function POST(request: Request) {
  try {
    const access = await requirePlatformAdmin(request);
    if (!access.ok) return platformResponse(access);
    const { kind, range } = await readJson(request);
    const period = analyticsRange(range);
    let body: object;
    if (kind === 'society_members') body = { items: await listSocietyMembers((await defaultSociety()).id) };
    else if (kind === 'analytics' && period) body = await businessAnalytics(period.key, true);
    else throw new ApiError('Unknown export.', 400);
    await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [access.user.id, `platform.export.${kind}`, null, now()]);
    return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleError(error); }
}
