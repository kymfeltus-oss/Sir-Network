import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { dbAll } from '@/lib/db';
import { authRequired, handleError } from '@/lib/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try { return NextResponse.json(await dbAll('SELECT t.id,t.title,t.state,t.extra,e.expires,ch.name AS channel_name FROM entitlements e JOIN records t ON t.id=e.tier_id LEFT JOIN channels ch ON ch.id=t.channel_id WHERE e.user_id=? ORDER BY e.expires DESC', [authRequired(await currentUser(request)).id])); }
  catch (error) { return handleError(error); }
}
