import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { testAccount } from '@/lib/suspension';
import { checkPrivacyChoice, savePrivacyChoice } from '@/lib/account-privacy';
import { dbGet, dbRun, dbTransaction } from '@/lib/db';
import { authRequired, handleError, readJson, safeUrl, text } from '@/lib/http';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const user = authRequired(await currentUser(request));
    const followers = await dbGet<{ count: number }>(`SELECT COUNT(*) AS count FROM follows WHERE following_id=? AND NOT ${testAccount('follows.follower_id')}`, [user.id]);
    const following = await dbGet<{ count: number }>('SELECT COUNT(*) AS count FROM follows WHERE follower_id=?', [user.id]);
    const posts = await dbGet<{ count: number }>("SELECT COUNT(*) AS count FROM records WHERE owner=? AND kind='post' AND state<>'archived'", [user.id]);
    return NextResponse.json({ id: user.id, name: user.name, handle: user.handle, bio: user.bio || '', website: user.website_url || '', avatar: user.avatar_url || '', private: Boolean(user.is_private), location: '', category: '', note: '', official: false, followers: Number(followers?.count || 0), following_count: Number(following?.count || 0), posts: Number(posts?.count || 0) });
  } catch (error) { return handleError(error); }
}

export async function PUT(request: Request) {
  try {
    const data = await readJson(request);
    const user = authRequired(await currentUser(request));
    const name = text(data.name, 'name', 80);
    const bio = text(data.bio, 'bio', 500, false);
    const website = safeUrl(text(data.website, 'website', 500, false));
    const avatar = typeof data.avatar === 'string' ? data.avatar.trim().slice(0, 500) : user.avatar_url || '';
    const isPrivate = typeof data.private === 'boolean' ? data.private : Boolean(user.is_private);
    await checkPrivacyChoice(user, isPrivate);
    await dbTransaction(async () => {
      await dbRun('UPDATE users SET name=?,bio=?,website_url=?,avatar_url=? WHERE id=?', [name, bio, website, avatar, user.id]);
      await savePrivacyChoice(Number(user.id), isPrivate);
    });
    return NextResponse.json({ ok: true });
  } catch (error) { return handleError(error); }
}
