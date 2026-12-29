/* Who may follow, see and publish what on SIR Social: private accounts, accounts under 18, media, removed posts and
   follower lists. Run it with `npm run test:social-privacy`.
   SIR_TEST_POSTGRES=postgres://… runs it on a throwaway PostgreSQL that has the site's schema. */
import { cleanUp, engine, load, request, rows, run, token } from './lib/direct.mjs';

const { ensureDatabaseSchema } = await load('lib/db.ts');
const { hashSession } = await load('lib/auth.ts');
const { createMedia } = await load('lib/social.ts');
const { settleReport } = await load('lib/moderation.ts');
const social = await load('app/api/social/[...path]/route.ts');
const userFollow = (await load('app/api/users/[userId]/follow/route.ts')).POST;
const socialFollow = (await load('app/api/social/accounts/[account]/follow/route.ts')).POST;
const followers = (await load('app/api/social/accounts/[account]/followers/route.ts')).GET;
const following = (await load('app/api/social/accounts/[account]/following/route.ts')).GET;
const socialProfile = (await load('app/api/social/profile/route.ts')).PUT;
const accountCenter = (await load('app/api/account-center/profile/route.ts')).PATCH;
const onboarding = await load('app/api/auth/onboarding/route.ts');
const posts = await load('app/api/social/posts/route.ts');
const post = await load('app/api/social/posts/[rid]/route.ts');
const record = await load('app/api/records/[rid]/route.ts');
const records = await load('app/api/records/route.ts');

let failures = 0;
const check = (name, ok, got = '') => { if (!ok) failures += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${typeof got === 'string' ? got : JSON.stringify(got)}`}`); };
const call = async (handler, params, who, method = 'GET', body) => {
  const response = await handler(request('/api/x', { method, cookie: who?.cookie, body }), { params: Promise.resolve(params) });
  const raw = await response.text();
  let json = null;
  try { json = JSON.parse(raw); } catch { /* a file */ }
  return { status: response.status, json };
};
const flag = value => value === true || value === 1;

await ensureDatabaseSchema();
const mark = token().replace(/[^a-z0-9]/gi, '').slice(0, 8).toLowerCase();
const person = async (name, { isPrivate = false, birthDate = '1990-01-01' } = {}) => {
  const handle = `${name}_${mark}`, email = `${handle}@example.test`, secret = token();
  const [{ id }] = await rows(`INSERT INTO users(email,handle,name,password,created,birth_year,is_private) VALUES(?,?,?,'x',1,?,${isPrivate ? 'TRUE' : 'FALSE'}) RETURNING id`, email, handle, name, Number(birthDate.slice(0, 4)));
  const [identity] = await rows("INSERT INTO identity_users(legacy_user_id,email,username,full_name,date_of_birth,account_status) VALUES(?,?,?,?,?,'active') RETURNING id", id, email, handle, name, birthDate);
  await run(`INSERT INTO social_profiles(user_id,is_private) VALUES(?,${isPrivate ? 'TRUE' : 'FALSE'})`, identity.id);
  await run('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)', hashSession(secret), id, 9999999999);
  return { id: Number(id), identity: Number(identity.id), handle, name, cookie: `sir_session=${secret}` };
};
const follows = async (from, to) => (await rows('SELECT 1 AS ok FROM follows WHERE follower_id=? AND following_id=?', from.id, to.id)).length === 1;
const pending = async (from, to) => (await rows("SELECT 1 AS ok FROM social_follow_requests WHERE requester=? AND target=? AND status='pending'", from.id, to.id)).length === 1;
const privacy = async who => ({ users: flag((await rows('SELECT is_private FROM users WHERE id=?', who.id))[0].is_private), profile: flag((await rows('SELECT is_private FROM social_profiles WHERE user_id=?', who.identity))[0].is_private) });
const both = (value, wanted) => value.users === wanted && value.profile === wanted;
const block = (who, target, active = true) => call(social.POST, { path: ['accounts', String(target.id), 'block'] }, who, 'POST', { active });

try {
  const hidden = await person('hidden', { isPrivate: true });
  const open = await person('open');
  const fan = await person('fan');
  const stranger = await person('stranger');
  const foe = await person('foe');
  const admin = await person('admin');

  // 1. Following through /api/users/{id}/follow.
  const follow = (who, target, body = { active: true }) => call(userFollow, { userId: String(target.id) }, who, 'POST', body);
  let answer = await follow(fan, hidden);
  check('1: following a private account only asks', answer.status === 200 && answer.json.following === false && answer.json.requested === true && !await follows(fan, hidden) && await pending(fan, hidden), answer);
  check('1: the owner is told about the request', (await rows("SELECT 1 AS ok FROM social_notices WHERE recipient=? AND actor=? AND kind='follow_request'", hidden.id, fan.id)).length === 1);
  // Without a request there would be nothing to accept below: ask through the other address.
  if (!await pending(fan, hidden)) { await run('DELETE FROM follows WHERE follower_id=? AND following_id=?', fan.id, hidden.id); await call(socialFollow, { account: String(hidden.id) }, fan, 'POST', { active: true }); }
  const [asked] = await rows('SELECT id FROM social_follow_requests WHERE requester=? AND target=?', fan.id, hidden.id);
  await call(social.POST, { path: ['follow-requests', String(asked.id), 'accept'] }, hidden, 'POST', {});
  check('1: once accepted, they follow', await follows(fan, hidden));
  answer = await follow(fan, hidden);
  check('1: an approved follower stays one', answer.json.following === true && await follows(fan, hidden) && !await pending(fan, hidden), answer);
  await follow(stranger, hidden, {});
  answer = await follow(stranger, hidden, {});
  check('1: pressing again without a choice withdraws the request', answer.json.following === false && answer.json.requested === false && !await pending(stranger, hidden), answer);
  answer = await follow(fan, open);
  check('1: a public account is followed straight away', answer.json.following === true && await follows(fan, open), answer);
  answer = await follow(fan, open, { active: false });
  check('1: unfollowing works', answer.json.following === false && !await follows(fan, open), answer);
  await block(open, foe);
  answer = await follow(foe, open);
  check('1: a blocked member cannot follow', answer.status === 404 && !await follows(foe, open), answer);
  answer = await follow(open, foe);
  check('1: nor can the member who blocked them', answer.status === 404 && !await follows(open, foe), answer);
  answer = await call(socialFollow, { account: String(hidden.id) }, stranger, 'POST', { active: true });
  check('1: the Social address still asks too', answer.json.requested === true && !await follows(stranger, hidden), answer);

  // 2. Under 18: turning 18 tomorrow, so the birth year alone says 18 already.
  const today = new Date();
  const birthDate = new Date(Date.UTC(today.getUTCFullYear() - 18, today.getUTCMonth(), today.getUTCDate() + 1)).toISOString().slice(0, 10);
  const minor = await person('minor', { isPrivate: true, birthDate });
  const socialForm = extra => ({ name: 'Someone', bio: 'Hi', website: '', ...extra });
  answer = await call(socialProfile, {}, minor, 'PUT', socialForm({ private: false }));
  check('2: Social refuses to make an account under 18 public', answer.status === 403 && both(await privacy(minor), true), answer);
  answer = await call(accountCenter, {}, minor, 'PATCH', { is_private: false });
  check('2: Account Center refuses too', answer.status === 403 && both(await privacy(minor), true), answer);
  answer = await call(onboarding.PATCH, {}, minor, 'PATCH', { step: 'privacy', is_private: false });
  check('2: profile setup keeps it private', answer.status === 200 && both(await privacy(minor), true), { answer, stored: await privacy(minor) });
  await run('UPDATE users SET is_private=FALSE WHERE id=?', minor.id);
  check('2: the database keeps it private whatever writes to it', (await privacy(minor)).users);
  check('2: the rest of the profile still saves', (await call(socialProfile, {}, minor, 'PUT', socialForm({ private: true }))).status === 200 && (await call(accountCenter, {}, minor, 'PATCH', { bio: 'New' })).status === 200 && both(await privacy(minor), true));
  const adult = await person('adult', { isPrivate: true, birthDate: new Date(Date.UTC(today.getUTCFullYear() - 18, today.getUTCMonth(), today.getUTCDate())).toISOString().slice(0, 10) });
  answer = await call(socialProfile, {}, adult, 'PUT', socialForm({ private: false }));
  check('2: from the 18th birthday it is their choice', answer.status === 200 && both(await privacy(adult), false), { answer, stored: await privacy(adult) });

  // 3. One privacy choice, wherever it was made.
  const mover = await person('mover');
  await call(socialProfile, {}, mover, 'PUT', socialForm({ private: true }));
  check('3: going private in Social is saved everywhere', both(await privacy(mover), true), await privacy(mover));
  // An account whose two copies already disagree.
  await run('UPDATE social_profiles SET is_private=FALSE WHERE user_id=?', mover.identity);
  answer = await call(onboarding.GET, {}, mover);
  check('3: profile setup shows the choice in force', answer.json.user.is_private === true, answer.json.user);
  answer = await call(accountCenter, {}, mover, 'PATCH', { bio: 'Edited' });
  check('3: saving something else in Account Center keeps it private', answer.json.account.profile.private === true && both(await privacy(mover), true), await privacy(mover));
  await run('UPDATE social_profiles SET is_private=FALSE WHERE user_id=?', mover.identity);
  const shown = (await call(accountCenter, {}, mover, 'PATCH', { is_private: (await (await load('lib/account-center.ts')).accountCenterPayload((await rows('SELECT * FROM users WHERE id=?', mover.id))[0], request('/api/x'))).profile.private }));
  check('3: Account Center shows, and so saves, the choice in force', shown.status === 200 && both(await privacy(mover), true), await privacy(mover));
  await call(accountCenter, {}, mover, 'PATCH', { is_private: false });
  check('3: an adult can still go public in Account Center', both(await privacy(mover), false));

  // 4. Uploaded media.
  const upload = async who => (await createMedia(who, new File([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])], 'a.png', { type: 'image/png' }))).id;
  const publish = async (who, format = 'photo') => { const media = await upload(who); const made = await call(posts.POST, {}, who, 'POST', { title: 'Picture', body: 'x', format, visibility: 'public', media: [media] }); return { id: made.json.id, media }; };
  const see = async (media, who) => (await call(social.GET, { path: ['media', media] }, who)).status;
  const secret = await publish(hidden);
  check('4: a signed-out visitor cannot open a private account\'s media', await see(secret.media, null) === 404);
  check('4: nor can a member who is not approved', await see(secret.media, stranger) === 404);
  check('4: an approved follower and the owner can', await see(secret.media, fan) === 200 && await see(secret.media, hidden) === 200);
  const shared = await publish(open);
  check('4: a public post\'s media opens for everyone', await see(shared.media, null) === 200 && await see(shared.media, stranger) === 200);
  check('4: but not across a block', await see(shared.media, foe) === 404);
  await run("UPDATE identity_users SET account_status='suspended' WHERE id=?", open.identity);
  check('4: nor for a suspended account', await see(shared.media, null) === 404 && await see(shared.media, stranger) === 404);
  await run("UPDATE identity_users SET account_status='active' WHERE id=?", open.identity);
  const story = await publish(open, 'story');
  check('4: a current Story\'s media opens', await see(story.media, null) === 200);
  await run('UPDATE social_details SET expires=1 WHERE record_id=?', story.id);
  check('4: an expired Story\'s media does not', await see(story.media, null) === 404 && await see(story.media, stranger) === 404);
  check('4: its owner still can', await see(story.media, open) === 200);
  await call(social.POST, { path: ['highlights'] }, open, 'POST', { title: 'Kept', story_ids: [story.id] });
  check('4: a Story kept in a highlight still opens', await see(story.media, stranger) === 200);
  check('4: except across a block', await see(story.media, foe) === 404);

  // 12. Someone else's file in a post: it cannot be attached, and a post that already names it does not open it.
  const extraOf = async id => { const [row] = await rows('SELECT extra FROM records WHERE id=?', id); return typeof row.extra === 'string' ? JSON.parse(row.extra) : row.extra; };
  const names = async (id, media) => JSON.stringify(await extraOf(id)).includes(media);
  const recordBody = (media, more = {}) => ({ kind: 'post', title: 'Mine', body: 'x', visibility: 'public', state: 'published', extra: { format: 'photo', media_ids: media }, ...more });
  const plain = async (who, more = {}) => (await call(posts.POST, {}, who, 'POST', { title: 'Mine', body: 'x', format: 'text', ...more })).json.id;
  const theirs = await publish(hidden);
  const target = await plain(fan);
  answer = await call(record.PUT, { rid: String(target) }, fan, 'PUT', recordBody([theirs.media]));
  check('12: editing a post cannot attach someone else\'s file', answer.status === 403 && !await names(target, theirs.media), answer);
  check('12: so it stays closed to a signed-out visitor', await see(theirs.media, null) === 404);
  const before = Number((await rows('SELECT COUNT(*) AS n FROM records'))[0].n);
  answer = await call(records.POST, {}, fan, 'POST', recordBody([theirs.media]));
  check('12: nor can a new record', answer.status === 403 && Number((await rows('SELECT COUNT(*) AS n FROM records'))[0].n) === before, answer);
  answer = await call(posts.POST, {}, fan, 'POST', { title: 'Mine', body: 'x', format: 'photo', media: [theirs.media] });
  check('12: nor can a new post', answer.status === 403, answer);
  const draft = (await call(social.POST, { path: ['drafts'] }, fan, 'POST', { title: 'Draft', body: 'x', format: 'text' })).json.id;
  answer = await call(social.PUT, { path: ['drafts', String(draft)] }, fan, 'PUT', { title: 'Draft', body: 'x', extra: { format: 'photo', media_ids: [theirs.media] } });
  check('12: nor can a draft', answer.status === 403 && !await names(draft, theirs.media), answer);
  const mixed = await upload(fan);
  answer = await call(record.PUT, { rid: String(target) }, fan, 'PUT', recordBody([mixed, theirs.media]));
  check('12: nor next to a file of one\'s own', answer.status === 403 && !await names(target, mixed), answer);
  // Files in the Blob store, which the live site uses.
  const storedId = `stored_${mark}_file_0001`;
  await run('INSERT INTO social_files(id,owner,pathname,mime,bytes,ready,created) VALUES(?,?,?,?,?,1,?)', storedId, hidden.id, `social/${storedId}.png`, 'image/png', 4, 1);
  answer = await call(record.PUT, { rid: String(target) }, fan, 'PUT', recordBody([storedId]));
  check('12: nor a file in the file store', answer.status === 403 && !await names(target, storedId), answer);

  // Posts made before the check: written straight to the database, as they would be found there.
  const plant = async (who, media) => { const id = await plain(who); await run('UPDATE records SET extra=? WHERE id=?', JSON.stringify({ format: 'photo', media, media_ids: [media] }), id); await run('UPDATE social_details SET media=? WHERE record_id=?', media, id); return id; };
  const planted = await plant(fan, theirs.media);
  await plant(fan, storedId);
  check('12: an older post naming it does not open it for anyone else', await see(theirs.media, null) === 404 && await see(theirs.media, stranger) === 404);
  check('12: nor a file in the file store', await see(storedId, null) === 404 && await see(storedId, stranger) === 404);
  check('12: an approved follower still sees it through the owner\'s post', await see(theirs.media, fan) === 200);
  await call(userFollow, { userId: String(hidden.id) }, fan, 'POST', { active: false });
  check('12: a former follower no longer can, not even through a post of their own', !await follows(fan, hidden) && await see(theirs.media, fan) === 404);
  await run('INSERT INTO follows(follower_id,following_id) VALUES(?,?)', fan.id, hidden.id);
  check('12: approved again, they can', await see(theirs.media, fan) === 200);
  await block(hidden, fan);
  check('12: a blocked member no longer can', await see(theirs.media, fan) === 404);
  await block(hidden, fan, false);
  await run('INSERT INTO follows(follower_id,following_id) VALUES(?,?)', fan.id, hidden.id);
  answer = await call(post.DELETE, { rid: String(theirs.id) }, hidden, 'DELETE');
  check('12: once its owner deletes the post, nobody else can', answer.status === 200 && await see(theirs.media, fan) === 404 && await see(theirs.media, null) === 404, answer);
  check('12: the older post itself is left as it was', (await rows('SELECT state FROM records WHERE id=?', planted))[0].state === 'published' && await names(planted, theirs.media));

  // What has to keep working.
  const own = await publish(open);
  answer = await call(record.PUT, { rid: String(own.id) }, open, 'PUT', recordBody([own.media], { title: 'Edited' }));
  check('12: editing one\'s own post keeps its file', answer.status === 200 && await names(own.id, own.media) && await see(own.media, null) === 200, answer);
  const second = await upload(open);
  answer = await call(record.PUT, { rid: String(own.id) }, open, 'PUT', recordBody([own.media, second]));
  check('12: and can add another of one\'s own', answer.status === 200 && await see(second, null) === 200, answer);
  const again = await plain(open, { format: 'photo', media: [own.media] });
  check('12: one file can be in two of its owner\'s posts', Boolean(again) && await see(own.media, stranger) === 200);
  answer = await call(records.POST, {}, open, 'POST', recordBody([], { extra: { format: 'photo', media: 'https://example.com/a.jpg', media_ids: ['https://example.com/a.jpg'] } }));
  check('12: a picture address elsewhere still saves', answer.status === 201, answer);
  const ownDraft = (await call(social.POST, { path: ['drafts'] }, open, 'POST', { title: 'Draft', body: 'x', format: 'photo', media: [second] })).json.id;
  answer = await call(social.PUT, { path: ['drafts', String(ownDraft)] }, open, 'PUT', { title: 'Draft 2', body: 'x', extra: { format: 'photo', media: second, media_ids: [second] } });
  check('12: a draft with one\'s own file still saves', answer.status === 200 && await names(ownDraft, second), answer);
  const avatar = await upload(hidden);
  await run('UPDATE users SET avatar_url=? WHERE id=?', `/api/social/media/${avatar}`, hidden.id);
  check('12: a private account\'s profile picture still opens for everyone', await see(avatar, null) === 200);
  const circle = (await call(social.POST, { path: ['circles'] }, open, 'POST', { name: 'Close friends', description: 'x' })).json.id;
  await call(social.POST, { path: ['circles', String(circle), 'join'] }, fan, 'POST', {});
  const inner = await upload(open);
  await plain(open, { format: 'photo', media: [inner], visibility: 'circle', circleId: circle, circle_id: circle });
  check('12: a circle\'s picture opens for its members only', await see(inner, fan) === 200 && await see(inner, stranger) === 404 && await see(inner, null) === 404, [await see(inner, fan), await see(inner, stranger)]);
  await run("INSERT INTO message_preferences(user_id,mode) VALUES(?,'all') ON CONFLICT(user_id) DO UPDATE SET mode=excluded.mode", stranger.id);
  answer = await call(social.POST, { path: ['messages', String(stranger.id)] }, fan, 'POST', { body: 'look', kind: 'share', shared_record_id: own.id, sharedRecordId: own.id });
  check('12: a post can still be shared in a message, and its picture opens', answer.status < 300 && await see(own.media, stranger) === 200, answer);

  // 5. Removed and archived posts.
  const state = async id => (await rows('SELECT state,title FROM records WHERE id=?', id))[0];
  const edits = {
    'the Social address': id => call(post.PUT, { rid: String(id) }, open, 'PUT', { title: 'Back', body: 'x', format: 'text', visibility: 'public', state: 'published' }),
    'the records address': id => call(record.PUT, { rid: String(id) }, open, 'PUT', { kind: 'post', title: 'Back', body: 'x' })
  };
  for (const [name, edit] of Object.entries(edits)) {
    const taken = (await call(posts.POST, {}, open, 'POST', { title: 'Reported', body: 'x', format: 'text' })).json.id;
    answer = await edit(taken);
    check(`5: ${name} edits a published post`, answer.status === 200 && (await state(taken)).title === 'Back', answer);
    const [report] = await rows("INSERT INTO reports(reporter,record_id,reason,created) VALUES(?,?,'Bad',1) RETURNING id", stranger.id, taken);
    await run("UPDATE records SET title='Reported' WHERE id=?", taken);
    await settleReport({ id: admin.id }, 'post', Number(report.id), 'remove');
    answer = await edit(taken);
    let now = await state(taken);
    check(`5: ${name} cannot bring back a removed post`, answer.status === 403 && now.state === 'hidden' && now.title === 'Reported', { answer, now });
    await run("UPDATE records SET state='archived' WHERE id=?", taken);
    answer = await edit(taken);
    now = await state(taken);
    check(`5: ${name} cannot change an archived post`, answer.status === 404 && now.state === 'archived' && now.title === 'Reported', { answer, now });
  }

  // 6. Follower and following lists.
  await follow(hidden, open);
  await follow(stranger, open);
  const list = async (handler, target, who) => { const result = await call(handler, { account: String(target.id) }, who); return { ...result, ids: (result.json?.items || []).map(item => item.id) }; };
  for (const [name, handler, member] of [['followers', followers, fan], ['following', following, open]]) {
    for (const [who, viewer] of [['a signed-out visitor', null], ['a member who is not approved', stranger]]) {
      answer = await list(handler, hidden, viewer);
      check(`6: ${who} sees no ${name} of a private account`, answer.status === 200 && answer.ids.length === 0 && answer.json.private === true, answer);
    }
    answer = await list(handler, hidden, fan);
    check(`6: an approved follower sees its ${name}`, answer.ids.includes(member.id), answer);
    answer = await list(handler, hidden, hidden);
    check(`6: so does its owner`, answer.ids.includes(member.id), answer);
    answer = await list(handler, open, foe);
    check(`6: ${name} are closed to a blocked member`, answer.status === 404, answer);
    answer = await list(handler, foe, open);
    check(`6: ${name} are closed to the member who blocked them`, answer.status === 404, answer);
  }
  answer = await list(followers, open, null);
  check('6: a public account without a channel lists its followers', answer.status === 200 && answer.ids.includes(stranger.id) && answer.ids.includes(hidden.id), answer);
  // fan follows open and foe; foe and open have blocked each other, but neither has blocked fan.
  await follow(fan, open);
  await follow(fan, foe);
  answer = await list(following, fan, open);
  check('6: the viewer\'s own blocks are left out of the following list', answer.ids.includes(open.id) && !answer.ids.includes(foe.id), answer);
  answer = await list(following, fan, stranger);
  check('6: other viewers see both', answer.ids.includes(open.id) && answer.ids.includes(foe.id), answer);
} finally { cleanUp(); }
console.log(failures ? `\n${failures} FAILED on ${engine}` : `\nALL PASS on ${engine}`);
process.exit(failures ? 1 : 0);
