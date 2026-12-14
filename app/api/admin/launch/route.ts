import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { now } from '@/lib/auth';
import { DatabaseUnavailableError, dbGet, dbRun } from '@/lib/db';
import { handleError, readJson, text } from '@/lib/http';
import { LAUNCH, launchForUser } from '@/lib/sir';

export const runtime = 'nodejs';

async function founderChannel() {
  const environmentId = String(process.env.SIR_FOUNDER_CHANNEL_ID || '').trim();
  const stored = environmentId || (await dbGet<{ value: string }>(
    "SELECT value FROM network_settings WHERE key='founder_channel'",
  ))?.value || '';
  const channelId = Number(stored);
  if (!Number.isSafeInteger(channelId) || channelId < 1) return null;
  return dbGet('SELECT id,name,handle FROM channels WHERE id=?', [channelId]);
}

export async function GET(request: Request) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;
    const launch = await launchForUser(access.user);
    const { rsvp: _rsvp, ...copy } = launch;
    const rsvps = await dbGet<{ count: number }>('SELECT COUNT(*) AS count FROM launch_rsvps');
    return NextResponse.json({
      copy: { ...LAUNCH, ...copy },
      founder: await founderChannel(),
      environment_managed: Boolean(String(process.env.SIR_FOUNDER_CHANNEL_ID || '').trim()),
      rsvps: Number(rsvps?.count || 0),
    });
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) return handleError(error);
    return handleError(error);
  }
}

export async function PUT(request: Request) {
  try {
    const access = await requireAdmin(request);
    if ('response' in access) return access.response;
    const data = await readJson(request);
    const clean = {
      description: text(data.description, 'description', 1500),
      editorial: text(data.editorial, 'editorial', 4000),
      bio: text(data.bio, 'bio', 4000),
      time: text(data.time, 'time', 120, false),
      location: text(data.location, 'location', 250),
    };
    await dbRun(
      "INSERT INTO network_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ['launch_copy', JSON.stringify(clean)],
    );
    await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [
      access.user.id,
      'launch.edit',
      null,
      now(),
    ]);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) return handleError(error);
    return handleError(error);
  }
}
