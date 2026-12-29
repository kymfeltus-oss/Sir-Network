import { NextResponse } from 'next/server';
import { currentUser, now, userOutput } from '@/lib/auth';
import { databaseMode, dbGet, dbRun } from '@/lib/db';
import { authRequired, bool, handleError, readJson, safeUrl, text, refuseObjectionable } from '@/lib/http';

export const runtime = 'nodejs';

export async function PATCH(request: Request) {
  try {
    const data = await readJson(request);
    const user = authRequired(await currentUser(request));
    const displayName = text(data.display_name, 'display_name', 80, false);
    const bio = text(data.bio, 'bio', 150, false);
    const website = safeUrl(text(data.website_url, 'website_url', 500, false));
    const interests = data.interests;
    const chosen = data.role === undefined ? 'member' : data.role;
    if (!Array.isArray(interests) || interests.length > 20 || interests.some(item => typeof item !== 'string' || !item.trim() || item.trim().length > 50)) throw new Error('Interests must be a list of up to 20 labels.');
    if (chosen !== 'member' && chosen !== 'creator') throw new Error('Choose a valid account role.');
    // Onboarding chooses between member and creator only. A staff account keeps its role.
    const role = ['owner', 'admin', 'producer'].includes(String(user.role || '').toLowerCase()) ? user.role : chosen;
    refuseObjectionable(...interests);
    const complete = bool(data.complete, 'complete');
    const cleaned = [...new Set(interests.map(item => String(item).trim()))];
    const completionValue = databaseMode() === 'postgres' ? complete : complete ? 1 : 0;
    await dbRun('UPDATE users SET name=?,bio=?,website_url=?,interests=?,interests_json=?,role=?,onboarding_completed=? WHERE id=?', [displayName || user.name, bio, website, cleaned.join(', '), JSON.stringify(cleaned), role, completionValue, user.id]);
    const fresh = await dbGet<any>('SELECT * FROM users WHERE id=?', [user.id]);
    await dbRun('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)', [user.id, complete ? 'onboarding.complete' : 'onboarding.save', user.id, now()]);
    return NextResponse.json({ user: userOutput(fresh), onboarding_completed: Boolean(fresh?.onboarding_completed) });
  } catch (error) {
    return handleError(error);
  }
}
