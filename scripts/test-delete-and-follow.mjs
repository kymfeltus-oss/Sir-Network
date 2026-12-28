/* Deleting every kind of post, who is suggested to follow, and the simulated accounts staying out. Run it with `npm run test:delete`.
   SIR_TEST_POSTGRES=postgres://… uses a throwaway PostgreSQL that has the site's schema. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { cleanUp, engine, load, request, root, rows, run, token } from './lib/direct.mjs';

const WILLIAM = 'EXECUTIVE_SIR_WILLIAM_USER_ID', KYM = 'EXECUTIVE_KYM_FELTUS_USER_ID';
delete process.env[WILLIAM]; delete process.env[KYM];
const { ensureDatabaseSchema, dbBool } = await load('lib/db.ts');
const { hashSession } = await load('lib/auth.ts');
const { createSocialRecord } = await load('lib/social.ts');
const record = await load('app/api/records/[rid]/route.ts'), one = await load('app/api/social/posts/[rid]/route.ts');
const feedRoute = (await load('app/api/social/feed/route.ts')).GET, suggested = (await load('app/api/users/suggested/route.ts')).GET;
const follow = (await load('app/api/social/accounts/[account]/follow/route.ts')).POST;
let failures = 0, total = 0;
const check = (name, ok, got = '') => { total += 1; if (!ok) failures += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${String(JSON.stringify(got)).slice(0, 400)}`}`); };
const call = async (handler, who, route, { method = 'GET', body, params = {} } = {}) => { const r = await handler(request(route, { method, cookie: who?.cookie, body }), { params: Promise.resolve(params) }); return { status: r.status, json: await r.json().catch(() => null) }; };

try {
  await ensureDatabaseSchema();
  const mark = token().replace(/[^a-z0-9]/gi, '').slice(0, 8).toLowerCase();
  const person = async (name, { role = 'member', admin = false, automated = false, hidden = false } = {}) => {
    const handle = `${name}_${mark}`, secret = token();
    const [{ id }] = await rows("INSERT INTO users(email,handle,name,password,created,role,admin,is_automated,is_private) VALUES(?,?,?,'x',1,?,?,?,?) RETURNING id", `${handle}@example.test`, handle, name, role, dbBool(admin), dbBool(automated), dbBool(hidden));
    await run("INSERT INTO identity_users(legacy_user_id,email,username,full_name,date_of_birth,account_status) VALUES(?,?,?,?,'1990-01-01','active')", id, `${handle}@example.test`, handle, name);
    await run('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)', hashSession(secret), id, 9999999999);
    return { id: Number(id), handle, cookie: `sir_session=${secret}` };
  };
  const william = await person('william', { role: 'owner', admin: true }), kym = await person('kym', { role: 'owner', admin: true });
  const admin = await person('admin', { role: 'admin', admin: true }), author = await person('author'), fan = await person('fan');
  const file = async who => { const id = token().slice(0, 24); await run("INSERT INTO social_media(id,owner,name,mime,bytes,data,created) VALUES(?,?,'test','image/webp',3,?,1)", id, who.id, Buffer.from('abc')); return id; };
  const exists = async id => Boolean((await rows('SELECT 1 AS ok FROM records WHERE id=?', id)).length);
  const hasFile = async id => Boolean((await rows('SELECT 1 AS ok FROM social_media WHERE id=?', id)).length);
  const remove = (who, id) => call(record.DELETE, who, '/x', { method: 'DELETE', params: { rid: String(id) } });
  const feedIds = async who => (await call(feedRoute, who, '/api/social/feed?view=all')).json.items.map(item => Number(item.id));

  for (const format of ['text', 'photo', 'video', 'audio', 'poll', 'reel', 'story', 'draft', 'scheduled post']) {
    const real = ['draft', 'scheduled post'].includes(format) ? 'text' : format, media = ['photo', 'video', 'audio', 'reel', 'story'].includes(real) ? await file(author) : null;
    const { id } = await createSocialRecord(author, { format: real, title: format, body: 'x', ...(media ? { media: [media] } : {}), ...(real === 'poll' ? { options: ['a', 'b'] } : {}), ...(format === 'draft' ? { state: 'draft' } : {}), ...(format === 'scheduled post' ? { due: Math.floor(Date.now() / 1000) + 3600 } : {}) });
    if (real === format) { await run("INSERT INTO actions(user_id,record_id,kind,created) VALUES(?,?,'like',1)", fan.id, id); await run('INSERT INTO comments(record_id,owner,body,created) VALUES(?,?,?,1)', id, fan.id, 'hello'); }
    await run("INSERT INTO audit(actor,action,object_id,created) VALUES(?,'user.follow',?,1)", fan.id, id); // A member with the same number.
    const refused = [(await remove(fan, id)).status, (await remove(admin, id)).status];
    check(`${format}: nobody else can delete it`, refused.every(status => status === 403) && (await remove(null, id)).status >= 400 && await exists(id), refused);
    const answer = await remove(author, id);
    check(`${format}: its owner deletes it, with its likes, comments and schedule`, answer.status === 200 && !await exists(id) && (await call(one.GET, author, '/x', { params: { rid: String(id) } })).status >= 400 && !(await feedIds(fan)).includes(id)
      && !(await rows('SELECT 1 AS ok FROM comments WHERE record_id=?', id)).length && !(await rows('SELECT 1 AS ok FROM actions WHERE record_id=?', id)).length && !(await rows('SELECT 1 AS ok FROM social_schedule WHERE record_id=?', id)).length, answer);
    if (media) check(`${format}: and no post opens its file any more`, !(await rows("SELECT 1 AS ok FROM records WHERE CAST(extra AS TEXT) LIKE '%' || ? || '%'", media)).length, await hasFile(media));
  }
  const reported = (await createSocialRecord(author, { title: 'reported', body: 'x' })).id;
  await run('INSERT INTO reports(record_id,reporter,reason,created) VALUES(?,?,?,1)', reported, fan.id, 'spam');
  const kept = await remove(author, reported);
  check('a reported post leaves every feed but is kept for moderators', kept.json.archived === true && await exists(reported) && !(await feedIds(fan)).includes(reported) && !(await feedIds(author)).includes(reported), kept);
  const taken = (await createSocialRecord(author, { title: 'taken down', body: 'x' })).id; await run("UPDATE records SET state='hidden' WHERE id=?", taken);
  check('a post a moderator took down cannot be erased by its owner', (await remove(author, taken)).status === 403 && await exists(taken));

  const ask = async (who, query = '') => (await call(suggested, who, `/api/users/suggested${query}`)).json;
  const popular = await person('popular'), robot = await person('robot', { automated: true }), quiet = await person('quiet', { hidden: true }), blocked = await person('blocked');
  for (const who of [author, admin, popular, quiet]) await run('INSERT INTO follows(follower_id,following_id) VALUES(?,?)', who.id, robot.id);
  for (const who of [author, admin]) await run('INSERT INTO follows(follower_id,following_id) VALUES(?,?)', who.id, popular.id);
  await run('INSERT INTO blocks(user_id,blocked_id) VALUES(?,?)', blocked.id, fan.id);
  let list = await ask(fan);
  check('without the verified identities nobody is put first or titled', Array.isArray(list) && list.every(item => item.designation === '') && list[0].id === popular.id, list);
  process.env[WILLIAM] = String(william.id); process.env[KYM] = String(kym.id);
  list = await ask(fan, '?new=1&limit=5');
  check('Sir William comes first, then Kym, then members', Number(list[0].id) === william.id && Number(list[1].id) === kym.id && list[0].designation === 'NETWORK OWNER' && list[1].designation === 'ENGINEER / DEVELOPER' && Number(list[2].id) === popular.id && list.length === 5, list);
  list = await ask(fan);
  check('never oneself, automated accounts or somebody who blocked you', ![fan.id, robot.id, blocked.id].some(id => list.some(item => Number(item.id) === id)));
  check('asking follows nobody', Number((await rows('SELECT COUNT(*) AS n FROM follows WHERE follower_id=?', fan.id))[0].n) === 0);
  await call(follow, fan, '/x', { method: 'POST', body: { active: true }, params: { account: String(william.id) } });
  await call(follow, fan, '/x', { method: 'POST', body: { active: true }, params: { account: String(quiet.id) } });
  list = await ask(fan, '?new=1');
  check('who is followed or asked is left out of new suggestions', Number(list[0].id) === kym.id && ![william.id, quiet.id].some(id => list.some(item => Number(item.id) === id)), list);
  check('signup still lists them, marked', (await ask(fan)).find(item => Number(item.id) === william.id)?.following === true);
  list = await ask(kym, '?new=1');
  check('Kym sees Sir William first and not Kym', Number(list[0].id) === william.id && !list.some(item => Number(item.id) === kym.id));
  await run("UPDATE users SET interests='jazz' WHERE id=?", author.id);
  const place = (items, who) => items.findIndex(item => Number(item.id) === who.id);
  list = await ask(fan, '?interests=jazz'); check('interests count for a member who allows it', place(list, author) < place(list, popular), list);
  await run('INSERT INTO user_privacy_preferences(user_id,personalized_recommendations,terms_version,privacy_version,terms_accepted_at,privacy_acknowledged_at,updated) VALUES(?,?,?,?,1,1,1)', fan.id, dbBool(false), 'x', 'x');
  list = await ask(fan, '?interests=jazz'); check('and not for one who turned personal suggestions off', place(list, popular) < place(list, author), list);
  // Simulated accounts: none is made, any left over is shown nowhere, and the tool deletes them and nothing else.
  check('the app makes no simulated accounts of its own', Number((await rows('SELECT COUNT(*) AS n FROM users WHERE is_automated=? AND id<>?', dbBool(true), robot.id))[0].n) === 0);
  const theirs = (await createSocialRecord(robot, { title: 'made up', body: 'x' })).id, real = (await createSocialRecord(author, { title: 'real', body: 'x' })).id;
  const story = (await createSocialRecord(robot, { format: 'story', body: 'x', media: [await file(robot)] })).id;
  const circle = Number((await rows("INSERT INTO social_circles(owner,name,description,visibility,created) VALUES(?,'Made up','x','public',1) RETURNING id", robot.id))[0].id);
  for (const id of [theirs, real]) for (const who of [robot, fan]) await run('INSERT INTO comments(record_id,owner,body,created) VALUES(?,?,?,1)', id, who.id, `from ${who.handle}`);
  await run("INSERT INTO actions(user_id,record_id,kind,created) VALUES(?,?,'like',1)", robot.id, real);
  await run("INSERT INTO social_notices(recipient,actor,kind,object_id,created) VALUES(?,?,'comment',?,1)", author.id, robot.id, real);
  const social = await load('lib/social.ts');
  const seen = [(await feedIds(fan)).includes(theirs), (await social.searchAccounts(fan, 'robot')).items.length, (await social.searchAccounts(null, 'robot')).items.length, await social.getProfileByHandle(robot.handle, fan),
    (await call(one.GET, fan, '/x', { params: { rid: String(theirs) } })).status === 200, (await call(one.GET, null, '/x', { params: { rid: String(story) } })).status === 200, (await social.listCircles(fan)).some(item => item.id === circle), (await social.listNotices(author)).items.some(item => item.actor.id === robot.id)];
  check('a left-over one is in no feed, search, profile, post, Story, circle or notice', seen.every(value => !value), seen);
  const thread = (await call((await load('app/api/records/[rid]/comments/route.ts')).GET, author, '/x', { params: { rid: String(real) } })).json;
  check('nor are its comments, while members’ stay', !JSON.stringify(thread).includes(robot.handle) && JSON.stringify(thread).includes(fan.handle), thread);
  check('its old posting address is gone', !fs.existsSync(`${root}/app/api/social/automated-cycle`));
  const tool = (...args) => { try { return execFileSync(process.execPath, ['scripts/simulated-accounts.mjs', ...args], { cwd: root, encoding: 'utf8', stdio: 'pipe' }); } catch (error) { return `REFUSED ${error.stderr}`; } };
  const people = async () => Number((await rows('SELECT COUNT(*) AS n FROM users'))[0].n), before = await people();
  const status = tool(); check('the tool lists them without changing anything', status.includes(robot.handle) && status.includes("members' comments on their posts: 1") && await people() === before, status);
  check('and will not delete without --confirm', tool('remove').startsWith('REFUSED') && await people() === before);
  const removed = tool('remove', '--confirm');
  check('removing takes them and what is theirs, and no member or member post', await people() === before - 1 && !await exists(theirs) && !await exists(story) && await exists(real) && (await rows('SELECT owner FROM comments WHERE record_id=?', real)).length === 1 && !(await rows('SELECT 1 AS ok FROM users WHERE id=?', robot.id)).length, removed);
  check('signed out: 401', (await call(suggested, null, '/api/users/suggested')).status === 401);
} catch (error) { failures += 1; console.log('FAIL  stopped:', error); }
console.log(`${engine}: ${total - failures} of ${total} passed`);
cleanUp();
process.exit(failures ? 1 : 0);
