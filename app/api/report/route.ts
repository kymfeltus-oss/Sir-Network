import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { ApiError, authRequired, handleError, readJson, text } from '@/lib/http';
import { CONTENT_TYPES, reportContent, type ContentType } from '@/lib/moderation';
import { enforceAuthRateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';

/** Reports a comment, a live chat message or a Society discussion. Posts use /api/records/{id}/report, direct messages
    /api/social/messages/{id}/report. */
export async function POST(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const data = await readJson(request);
    const type = data.type as ContentType;
    if (!CONTENT_TYPES.includes(type)) throw new ApiError('Choose what to report.', 400);
    enforceAuthRateLimit(request, 'report', String(user.id), 30);
    await reportContent(request, user, type, Number(data.id), text(data.reason, 'reason', 500));
    return NextResponse.json({ ok: true });
  } catch (error) { return handleError(error); }
}
