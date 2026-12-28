/* Sir William's welcome post: one post, who may pin it, where it comes first, and that likes, comments, editing, blocks and
   moderation work as on any post. Run it with `npm run test:welcome`. SIR_TEST_POSTGRES=postgres://… uses a throwaway
   PostgreSQL that has the site's schema. */
import { cleanUp, engine, load, request, rows, run, token } from './lib/direct.mjs';

const WILLIAM = 'EXECUTIVE_SIR_WILLIAM_USER_ID';
delete process.env[WILLIAM]; delete process.env.EXECUTIVE_KYM_FELTUS_USER_ID;
const { ensureDatabaseSchema, dbBool } = await load('lib/db.ts');
const { hashSession } = await load('lib/auth.ts');
const { analytics } = await load('lib/social.ts');
const posts = await load('app/api/social/posts/route.ts'), one = await load('app/api/social/posts/[rid]/route.ts');
const welcome = (await load('app/api/social/welcome/route.ts')).POST, feedRoute = (await load('app/api/social/feed/route.ts')).GET;
const profileRoute = (await load('app/api/social/accounts/[account]/posts/route.ts')).GET;
const act = (await load('app/api/records/[rid]/action/route.ts')).POST, comment = (await load('app/api/records/[rid]/comments/route.ts')).POST;

let failures = 0, total = 0;
const check = (name, ok, got = '') => { total += 1; if (!ok) failures += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${String(JSON.stringify(got)).slice(0, 400)}`}`); };
const call = async (handler, who, route, { method = 'GET', body, params = {} } = {}) => { const r = await handler(request(route, { method, cookie: who?.cookie, body }), { params: Promise.resolve(params) }); return { status: r.status, json: await r.json().catch(() => null) }; };
const now = () => Math.floor(Date.now() / 1000);

try {
  await ensureDatabaseSchema();
  const mark = token().replace(/[^a-z0-9]/gi, '').slice(0, 8).toLowerCase();
  const person = async (name, created, { role = 'member', admin = false } = {}) => {
    const handle = `${name}_${mark}`, secret = token();
    const [{ id }] = await rows("INSERT INTO users(email,handle,name,password,created,role,admin) VALUES(?,?,?,'x',?,?,?) RETURNING id", `${handle}@example.test`, handle, name, created, role, dbBool(admin));
    await run('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)', hashSession(secret), id, 9999999999);
    return { id: Number(id), handle, cookie: `sir_session=${secret}` };
  };
  const william = await person('william', 1, { role: 'owner', admin: true }), admin = await person('admin', 1, { role: 'admin', admin: true }), early = await person('early', 1);
  const publish = async (who, title, body) => (await call(posts.POST, who, '/x', { method: 'POST', body: { title, body, format: 'text' } })).json.id;
  const pin = (who, id, pinned = true) => call(welcome, who, '/x', { method: 'POST', body: { id, pinned } });
  const feed = async (who, more = '&welcome=1') => (await call(feedRoute, who, `/api/social/feed?view=all${more}`)).json;
  const profile = async (who, more = '') => (await call(profileRoute, who, `/x${more}`, { params: { account: william.handle } })).json;
  const ids = page => page.items.map(item => Number(item.id));

  const id = await publish(william, 'WELCOME TO SIR. NETWORK.', "I'm Sir William.\n\nWelcome to the family.");
  check('without the verified identity nobody can pin', (await pin(william, id)).status === 403);
  process.env[WILLIAM] = String(william.id);
  check('his menu offers it on his own post only', (await profile(william)).items[0].welcome_offer === true && !(await profile(early)).items[0].welcome_offer);
  for (const [name, who, status] of [['a visitor', null, 401], ['a member', early, 403], ['another admin', admin, 403]]) check(`${name} cannot pin it`, (await pin(who, id)).status === status);
  const foreign = await publish(early, 'Mine', 'x'); check('he cannot pin someone else’s post', (await pin(william, foreign)).status === 400);
  check('he pins it', (await pin(william, id)).status === 200);
  const later = []; for (let i = 0; i < 22; i++) later.push(await publish(william, `Later ${i}`, 'x'));
  check('there can only be one', (await pin(william, later[0])).status === 409);

  const first = await profile(null), second = await profile(null, `?before=${first.next}`);
  check('it is first on his profile, with its look', ids(first)[0] === id && first.items[0].welcome?.pinned === true && first.items[0].welcome.designation === 'NETWORK OWNER', first.items[0]);
  check('and is there once, over all pages', [...ids(first), ...ids(second)].filter(value => value === id).length === 1 && new Set([...ids(first), ...ids(second)]).size === 23, [ids(first), ids(second)]);

  const fan = await person('fan', now() + 1), friend = await person('friend', now() + 1), blocker = await person('blocker', now() + 1);
  let page = await feed(fan);
  check('it opens a new member’s first feed, once', ids(page)[0] === id && ids(page).filter(value => value === id).length === 1, ids(page));
  check('it is still first when they come back that day', ids(await feed(fan))[0] === id);
  check('Search and Discover are unchanged', ids(await feed(friend, ''))[0] === later.at(-1));
  check('members from before it, he himself and visitors get the normal feed', (await Promise.all([early, william, null].map(who => feed(who)))).every(list => ids(list)[0] === later.at(-1)));
  await run('UPDATE social_story_views SET created=? WHERE user_id=?', now() - 86_500, fan.id);
  check('after a day it takes its normal place', ids(await feed(fan))[0] === later.at(-1));
  check('it is one stored post', Number((await rows("SELECT COUNT(*) AS n FROM records WHERE title='WELCOME TO SIR. NETWORK.'"))[0].n) === 1);
  check('and is not counted as a Story view', (await analytics({ id: william.id })).story_views === 0);

  await call(act, fan, '/x', { method: 'POST', body: { kind: 'like', active: true }, params: { rid: String(id) } });
  const said = await call(comment, fan, '/x', { method: 'POST', body: { body: 'Fan, from Atlanta' }, params: { rid: String(id) } });
  await call(comment, friend, '/x', { method: 'POST', body: { body: `@${fan.handle} hello from Dallas` }, params: { rid: String(id) } });
  page = await feed(friend);
  check('members share one thread and one like count', [200, 201].includes(said.status) && ids(page)[0] === id && page.items[0].comments === 2 && page.items[0].likes === 1, page.items[0]);
  const read = () => call(one.GET, null, '/x', { params: { rid: String(id) } });
  check('the post page shows the same thread', (await read()).json.comment_items.length === 2);

  const edit = (who, title) => call(one.PUT, who, '/x', { method: 'PUT', body: { title, body: 'New words', format: 'text' }, params: { rid: String(id) } });
  check('only he can edit it', (await edit(fan, 'Hacked')).status !== 200 && (await edit(william, 'WELCOME HOME.')).status === 200);
  const changed = (await read()).json; check('an edit keeps its look, pin, likes and comments', changed.title === 'WELCOME HOME.' && changed.body === 'New words' && changed.welcome?.pinned && changed.comments === 2 && changed.likes === 1, changed);

  await run('INSERT INTO blocks(user_id,blocked_id) VALUES(?,?)', blocker.id, william.id);
  check('someone who blocked him never gets it', !ids(await feed(blocker)).includes(id));
  await run("UPDATE records SET state='hidden' WHERE id=?", id);
  check('a moderator can still take it down everywhere', !ids(await feed(friend)).includes(id) && !ids(await profile(null)).includes(id) && (await read()).status !== 200);
  await run("UPDATE records SET state='published' WHERE id=?", id);

  check('he unpins it', (await pin(william, id, false)).status === 200);
  const calm = await profile(null); check('then it takes its normal place on both, and keeps its look', ids(calm)[0] === later.at(-1) && ids(await feed(friend))[0] === later.at(-1) && (await read()).json.welcome?.pinned === false);
  check('and can pin it again', (await pin(william, id)).status === 200 && ids(await profile(null))[0] === id);
} catch (error) { failures += 1; console.log('FAIL  stopped:', error); }
console.log(`${engine}: ${total - failures} of ${total} passed`);
cleanUp();
process.exit(failures ? 1 : 0);
