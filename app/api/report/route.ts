import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { ApiError, authRequired, handleError, readJson, text } from '@/lib/http';
import { reportContent } from '@/lib/moderation';
import { enforceAuthRateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';

/** Reports a comment or a live chat message. Posts use /api/records/{id}/report. */
export async function POST(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const data = await readJson(request);
    if (data.type !== 'comment' && data.type !== 'live_chat') throw new ApiError('Choose what to report.', 400);
    enforceAuthRateLimit(request, 'report', String(user.id), 30);
    await reportContent(user, data.type, Number(data.id), text(data.reason, 'reason', 500));
    return NextResponse.json({ ok: true });
  } catch (error) { return handleError(error); }
}
