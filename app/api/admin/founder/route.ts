import { NextResponse } from 'next/server';
import { now } from '@/lib/auth';
import { DatabaseUnavailableError, dbGet, dbRun } from '@/lib/db';
import { handleError, readJson } from '@/lib/http';
import { platformResponse, requirePlatformAdmin } from '@/lib/platform-admin';

export const runtime = 'nodejs';

export async function PUT(request: Request) {
  try {
    const access = await requirePlatformAdmin(request);
    if (!access.ok) return platformResponse(access);
    if (String(process.env.SIR_FOUNDER_CHANNEL_ID || '').trim()) {
      return NextResponse.json(
        { detail: 'Founder assignment is controlled by the server environment.' },
        { status: 409 },
      );
    }

    const data = await readJson(request);
    const channelId = Number(data.channel_id);
    if (!Number.isSafeInteger(channelId) || channelId < 0) {
      throw new Error('Invalid channel ID.');
    }
    if (channelId > 0) {
      const channel = await dbGet('SELECT 1 AS ok FROM channels WHERE id=?', [channelId]);
      if (!channel) return NextResponse.json({ detail: 'Creator channel not found.' }, { status: 404 });
    }

    await dbRun(
      "INSERT INTO network_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ['founder_channel', String(channelId)],
    );
    await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [
      access.user.id,
      'founder.assign',
      channelId || null,
      now(),
    ]);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) return handleError(error);
    return handleError(error);
  }
}
