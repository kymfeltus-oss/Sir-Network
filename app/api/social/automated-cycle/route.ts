import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { DatabaseUnavailableError } from '@/lib/db';
import { ownerResponse, requireOwner } from '@/lib/live/auth';
import { runAutomatedSocialCycle } from '@/lib/social';

export const runtime = 'nodejs';

/**
 * Automated social cycle: /api/social/automated-cycle
 *
 * Each run, 1–3 official/automated accounts (users.is_automated) publish a post or Story from curated templates, and one
 * of them likes or comments on a recent public member post. See runAutomatedSocialCycle() in lib/social.ts.
 *
 * - GET  → scheduled runs only. Requires `Authorization: Bearer ${CRON_SECRET}`. A cookie session is never accepted
 *          here, so a link or <img> on another site cannot trigger a run.
 * - POST → the owner cockpit button (an owner session through requireOwner(); proxy.ts checks Origin on POST),
 *          or the same CRON_SECRET bearer.
 *
 * Scheduling (not configured: there is no vercel.json yet). Vercel Schedules replace legacy Cron Jobs. A `path` target
 * sends the CRON_SECRET bearer this route checks, e.g. every 4 hours in vercel.json:
 *   "schedules": { "automated-social-cycle": { "schedule": "0 *\/4 * * *", "path": "/api/social/automated-cycle", "requestMethod": "GET" } }
 * Vercel's guidance prefers a private `function` target (@vercel/schedules handleSchedule + a schedule/v1beta trigger),
 * which needs no secret but adds that package. Choose one before enabling it. Set CRON_SECRET (16+ random characters)
 * in the project's environment variables either way for the bearer to work.
 */

function hasCronBearer(request: Request) {
  const secret = process.env.CRON_SECRET || '';
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') || '');
  if (!secret || !match) return false;
  // Constant-time comparison of fixed-length digests: neither the secret's content nor its length leaks.
  const given = crypto.createHash('sha256').update(match[1].trim()).digest();
  const expected = crypto.createHash('sha256').update(secret).digest();
  return crypto.timingSafeEqual(given, expected);
}

const noStore = { 'Cache-Control': 'no-store' };

async function runCycle() {
  try {
    const summary = await runAutomatedSocialCycle();
    return NextResponse.json(summary, { headers: noStore });
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) return NextResponse.json({ error: 'Database unavailable.' }, { status: 503, headers: noStore });
    console.error('Automated social cycle failed:', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'Automated social cycle failed.' }, { status: 500, headers: noStore });
  }
}

export async function GET(request: Request) {
  if (!hasCronBearer(request)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401, headers: noStore });
  return runCycle();
}

export async function POST(request: Request) {
  if (!hasCronBearer(request)) {
    const auth = await requireOwner(request);
    if (!auth.ok) {
      const denied = ownerResponse(auth);
      denied.headers.set('Cache-Control', 'no-store');
      return denied;
    }
  }
  return runCycle();
}
