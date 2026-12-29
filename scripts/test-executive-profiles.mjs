/* The two executive profiles: who is one, who may edit and see one, what is counted, and that their files are kept.
   Run it with `npm run test:executive`. The file store is a stand-in: nothing leaves this computer.
   SIR_TEST_POSTGRES=postgres://… runs it on a throwaway PostgreSQL that has the site's schema. */
import { registerHooks } from 'node:module';
import { cleanUp, engine, load, request, rows, run, token } from './lib/direct.mjs';

globalThis.deletedFiles = [];
const store = `export const del=async p=>{globalThis.deletedFiles.push(p)};export const head=async()=>({size:10});export const issueSignedToken=async()=>'t';export const presignUrl=async(t,o)=>({presignedUrl:'https://files.test/'+o.pathname});`;
registerHooks({ resolve: (name, context, next) => name === '@vercel/blob' ? { url: `data:text/javascript,${encodeURIComponent(store)}`, shortCircuit: true } : next(name, context) });
process.env.BLOB_READ_WRITE_TOKEN = 'stand-in';
// The site reads a stored file once, to check that it holds no location.
globalThis.fetch = async url => { if (!String(url).startsWith('https://files.test/')) throw new Error(`These tests make no outside requests: ${url}`); return new Response(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0])); };
const WILLIAM = 'EXECUTIVE_SIR_WILLIAM_USER_ID', KYM = 'EXECUTIVE_KYM_FELTUS_USER_ID';
delete process.env[WILLIAM]; delete process.env[KYM];

const { ensureDatabaseSchema, dbBool, dbTransaction } = await load('lib/db.ts');
const { hashSession } = await load('lib/auth.ts');
const { executiveIdentity } = await load('lib/executive/identity.ts');
const { removeExecutiveSettings } = await load('lib/executive/store.ts');
const { profileHeader, profileMetrics } = await load('lib/profile-header.ts');
const { getProfileByHandle, deleteMedia } = await load('lib/social.ts');
const { storedMedia, deleteAllStoredMedia } = await load('lib/social-storage.ts');
const { requireOwner } = await load('lib/live/auth.ts');
const editor = await load('app/api/social/executive/route.ts');
const view = (await load('app/api/social/accounts/[account]/executive/route.ts')).GET;
const file = (await load('app/api/social/accounts/[account]/executive/[slot]/route.ts')).GET;
const standard = (await load('app/api/social/accounts/[account]/route.ts')).GET;
const upload = (await load('app/api/social/media/upload/route.ts')).PUT;

let failures = 0, total = 0;
const check = (name, ok, got = '') => { total += 1; if (!ok) failures += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${JSON.stringify(got)}`}`); };
const call = async (handler, who, { method = 'GET', body, params = {} } = {}) => {
  const response = await handler(request('/api/x', { method, cookie: who?.cookie, body }), { params: Promise.resolve(params) });
  const raw = await response.text();
  let json = null; try { json = JSON.parse(raw); } catch { /* a file */ }
  return { status: response.status, json, location: response.headers.get('location') };
};

await ensureDatabaseSchema();
const mark = token().replace(/[^a-z0-9]/gi, '').slice(0, 8).toLowerCase();
const person = async (name, { role = 'member', admin = false, automated = false } = {}) => {
  const handle = `${name}_${mark}`, secret = token();
  const [{ id }] = await rows("INSERT INTO users(email,handle,name,password,created,role,admin,is_automated) VALUES(?,?,?,'x',1,?,?,?) RETURNING id", `${handle}@example.test`, handle, name, role, dbBool(admin), dbBool(automated));
  await run("INSERT INTO identity_users(legacy_user_id,email,username,full_name,date_of_birth,account_status) VALUES(?,?,?,?,'1990-01-01','active')", id, `${handle}@example.test`, handle, name);
  await run('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)', hashSession(secret), id, 9999999999);
  return { id: Number(id), handle, cookie: `sir_session=${secret}` };
};
const post = async (owner, { state = 'published', visibility = 'public', format = 'text' } = {}) => {
  const extra = JSON.stringify({ format });
  const [{ id }] = await rows("INSERT INTO records(kind,owner,title,body,extra,visibility,state,created,updated) VALUES('post',?,'t','b',?,?,?,1,1) RETURNING id", owner.id, extra, visibility, state);
  await run('INSERT INTO social_details(record_id,format) VALUES(?,?)', id, format);
  return Number(id);
};
const stored = async (owner, mime, created = 1) => {
  const id = token().slice(0, 24);
  await storedMedia(id); // Creates the table on first use.
  await run('INSERT INTO social_files(id,owner,pathname,mime,bytes,ready,created) VALUES(?,?,?,?,10,1,?)', id, owner.id, `social/${id}`, mime, created);
  return id;
};
const kept = async id => Boolean((await rows('SELECT 1 AS ok FROM social_files WHERE id=?', id)).length);
const role = (who, value) => run('UPDATE users SET role=? WHERE id=?', value, who.id);
const follow = (from, to) => run('INSERT INTO follows(follower_id,following_id) VALUES(?,?)', from.id, to.id);
const like = (who, id) => run("INSERT INTO actions(user_id,record_id,kind,created) VALUES(?,?,'like',1)", who.id, id);

const william = await person('william', { role: 'owner', admin: true });
const kym = await person('kym');
const admin = await person('admin', { role: 'admin', admin: true });
const producer = await person('producer', { role: 'producer' });
const otherOwner = await person('otherowner', { role: 'owner' });
const fan = await person('fan'), foe = await person('foe');
const bot = await person('bot', { automated: true });
const everyone = { william, kym, admin, producer, otherOwner, fan };
const show = (who, viewer) => call(view, viewer, { params: { account: who.handle } });
const get = who => call(editor.GET, who);
const put = (who, version, content, more = {}) => call(editor.PUT, who, { method: 'PUT', body: { version, content, ...more } });
const publish = (who, version, published = true) => call(editor.POST, who, { method: 'POST', body: { version, published } });

// 1. Identity
for (const [name, who] of Object.entries(everyone)) check(`1: with no ids set, ${name} is standard`, await executiveIdentity(who.id) === null);
process.env[WILLIAM] = String(william.id); process.env[KYM] = String(kym.id);
let identity = await executiveIdentity(william.id);
check('1: Sir William is the network owner, in gold', identity?.designation === 'NETWORK OWNER' && identity.emblem === 'gold-crown' && identity.verification === 'gold' && identity.collection === 'Sir’s Picks' && identity.replayCategory === 'Sunday Night Live', identity);
identity = await executiveIdentity(kym.id);
check('1: Kym is the engineer, in platinum', identity?.designation === 'ENGINEER / DEVELOPER' && identity.emblem === 'platinum-engineering' && identity.verification === 'platinum' && identity.collection === 'Kym’s Lab', identity);
for (const name of ['admin', 'producer', 'otherOwner', 'fan']) check(`1: ${name} is not an executive`, await executiveIdentity(everyone[name].id) === null);
for (const value of ['admin', 'producer', 'member', '']) { await role(william, value); check(`1: his account with role "${value}" is standard, admin flag or not`, await executiveIdentity(william.id) === null); }
await role(william, 'owner');
for (const value of ['owner', 'admin', 'member']) { await role(kym, value); check(`1: Kym's designation is the same with role "${value}"`, (await executiveIdentity(kym.id))?.slug === 'kym-feltus'); }
check('1: Kym as a member gets no production access', !(await requireOwner(request('/x', { cookie: kym.cookie }))).ok);
for (const value of ['', '0', '-1', `${william.id}x`, `${william.id}.0`, william.handle, '1e3']) { process.env[WILLIAM] = value; check(`1: the setting "${value.replace(mark, '…')}" names nobody`, await executiveIdentity(william.id) === null); }
process.env[WILLIAM] = String(kym.id);
check('1: one id in both settings verifies neither', await executiveIdentity(kym.id) === null && await executiveIdentity(william.id) === null);
process.env[WILLIAM] = String(william.id);
await run("UPDATE identity_users SET account_status='suspended' WHERE legacy_user_id=?", kym.id);
check('1: a suspended account is not an executive', await executiveIdentity(kym.id) === null);
await run("UPDATE identity_users SET account_status='active' WHERE legacy_user_id=?", kym.id);

// 2. Editing
let answer = await get(null);
check('2: signed out: 401 to read, save and publish', answer.status === 401 && (await put(null, 0, {})).status === 401 && (await publish(null, 0)).status === 401, answer);
for (const name of ['admin', 'producer', 'otherOwner', 'fan']) check(`2: ${name} can't read, save or publish one`, (await get(everyone[name])).status === 403 && (await put(everyone[name], 0, { headline: 'x' })).status === 403 && (await publish(everyone[name], 0)).status === 403);
answer = await put(william, 0, { headline: 'Host of Sunday Night Live' });
check('2: Sir William saves his', answer.status === 200 && answer.json.draft.headline === 'Host of Sunday Night Live' && answer.json.version === 1, answer);
check('2: Kym still has an empty one', (await get(kym)).json.version === 0);
answer = await put(kym, 0, { headline: 'Building the network' });
check('2: Kym saves theirs, and his is unchanged', answer.status === 200 && (await get(william)).json.draft.headline === 'Host of Sunday Night Live', answer);
for (const extra of [{ user_id: william.id }, { slug: 'sir-william' }, { handle: william.handle }]) check(`2: naming another account (${Object.keys(extra)[0]}) is refused`, (await put(kym, 1, { headline: 'x' }, extra)).status === 400);
for (const field of ['designation', 'verification', 'identity', 'emblem']) check(`2: ${field} can't be set`, (await put(kym, 1, { [field]: 'gold' })).status === 400);
check('2: an old version is refused', (await put(william, 0, { headline: 'late' })).status === 409);
const race = await Promise.all([put(william, 1, { headline: 'A' }), put(william, 1, { headline: 'B' })]);
check('2: of two saves at once, one wins', race.map(entry => entry.status).sort().join() === '200,409', race);
await role(william, 'admin');
check('2: without the owner role he can no longer edit', (await get(william)).status === 403 && (await put(william, 2, { headline: 'x' })).status === 403);
await role(william, 'owner');
await put(william, 2, { headline: 'Host of Sunday Night Live' });

// 3. Files and content
const portrait = await stored(william, 'image/jpeg'), greeting = await stored(william, 'audio/mpeg'), video = await stored(william, 'video/mp4');
const kymFile = await stored(kym, 'image/webp');
const sound = { media: greeting, title: 'A word from Sir William', duration: 18, peaks: [1, 50, 100] };
check('3: a file of the other executive is refused', (await put(william, 3, { portrait: kymFile })).status === 403);
check('3: the wrong type of file is refused', (await put(william, 3, { portrait: greeting })).status === 400 && (await put(william, 3, { portrait: video })).status === 400 && (await put(william, 3, { greeting: { ...sound, media: portrait } })).status === 400);
check('3: a bad waveform or length is refused', (await put(william, 3, { greeting: { ...sound, peaks: [101] } })).status === 400 && (await put(william, 3, { greeting: { ...sound, duration: 9999 } })).status === 400);
const open = await post(fan), draftPost = await post(fan, { state: 'draft' }), members = await post(fan, { visibility: 'members' }), story = await post(fan, { format: 'story' });
for (const [name, id] of Object.entries({ draftPost, members, story })) check(`3: ${name} can't be picked`, (await put(william, 3, { collection: [id] })).status === 400);
check('3: the same post twice is refused', (await put(william, 3, { collection: [open, open] })).status === 400);
answer = await put(william, 3, { portrait, greeting: sound, collection: [open] });
check('3: his portrait, greeting and picks are saved', answer.status === 200, answer);
const uploadAs = (who, type, purpose, bytes = 1000) => call(upload, who, { method: 'PUT', body: { type, bytes, ...(purpose ? { purpose } : {}) } });
check('3: an executive may upload a greeting', (await uploadAs(kym, 'audio/mpeg', 'executive')).status === 201);
check('3: a member may not', (await uploadAs(fan, 'audio/mpeg', 'executive')).status === 403 && (await uploadAs(admin, 'audio/mpeg', 'executive')).status === 403);
check('3: posts still take no sound files', (await uploadAs(fan, 'audio/mpeg')).status === 400 && (await uploadAs(kym, 'audio/mpeg')).status === 400);
check('3: a member still uploads photos', (await uploadAs(fan, 'image/jpeg')).status === 201);
check('3: a greeting over 10 MB is refused', (await uploadAs(kym, 'audio/mpeg', 'executive', 11 * 1024 * 1024)).status === 400);

// 4. What visitors see
const slot = (who, name, viewer) => call(file, viewer, { params: { account: who.handle, slot: name } });
answer = await show(william, null);
check('4: a draft is not shown, nor its files', answer.status === 200 && answer.json.executive === null && (await slot(william, 'portrait', null)).status === 404, answer);
answer = await publish(william, 4);
check('4: he publishes', answer.status === 200, answer);
answer = await show(william, null);
check('4: a signed-out visitor sees it', answer.json?.executive?.identity.slug === 'sir-william' && answer.json.executive.collection.items[0]?.id === open && answer.json.executive.greeting.duration === 18, answer);
check('4: the header carries nothing privileged', !/designation|verification|emblem|collection|greeting/.test(JSON.stringify(answer.json?.header)), answer.json?.header);
check('4: his handle is the real one', answer.json?.header.handle === william.handle);
check('4: no settings or file owner leak', !/requiredRole|"setting"|EXECUTIVE_/.test(JSON.stringify(answer.json)));
check('4: the portrait and greeting open', (await slot(william, 'portrait', null)).location === `https://files.test/social/${portrait}` && (await slot(william, 'greeting', fan)).status === 302);
check('4: any other slot is 404', (await slot(william, 'draft', null)).status === 404);
await put(william, 5, { headline: 'Not yet public' });
check('4: a later draft stays hidden', (await show(william, null)).json.executive.headline === 'Host of Sunday Night Live');
check('4: Kym is standard until published', (await show(kym, null)).json.executive === null);
for (const name of ['admin', 'otherOwner', 'fan']) check(`4: ${name}'s profile is standard`, (await show(everyone[name], william)).json.executive === null);
check('4: an unknown account is 404', (await show({ handle: 'nobody' }, null)).status === 404);
await run('INSERT INTO blocks(user_id,blocked_id) VALUES(?,?)', william.id, foe.id);
check('4: a blocked member gets neither profile nor files', (await show(william, foe)).json.executive === null && (await slot(william, 'portrait', foe)).status === 404);
await run('UPDATE users SET is_private=? WHERE id=?', dbBool(true), william.id);
check('4: a private account shows only to its followers', (await show(william, null)).json.executive === null && (await show(william, fan)).json.executive === null && (await slot(william, 'portrait', null)).status === 404);
await follow(fan, william);
check('4: an approved follower sees it', (await show(william, fan)).json.executive?.identity.slug === 'sir-william');
await run('UPDATE users SET is_private=? WHERE id=?', dbBool(false), william.id);
await role(william, 'admin');
check('4: losing the owner role closes it at once', (await show(william, null)).json.executive === null && (await slot(william, 'portrait', null)).status === 404);
await role(william, 'owner');
await run('UPDATE records SET state=? WHERE id=?', 'hidden', open);
check('4: a pick removed by a moderator disappears', (await show(william, null)).json.executive.collection.items.length === 0);
await run('UPDATE records SET state=? WHERE id=?', 'published', open);

// 5. Counts and messages
const mine = await post(william), hidden = await post(william, { state: 'draft' });
await follow(bot, william); await follow(admin, william); await follow(william, kym);
for (const [who, id] of [[fan, mine], [admin, mine], [bot, mine], [fan, hidden]]) await like(who, id);
let counts = await profileMetrics(william.id);
check('5: 2 people follow, 2 like: automated accounts and drafts are left out', counts.followers === 2 && counts.following === 1 && counts.likes === 2, counts);
const card = await getProfileByHandle(william.handle, null);
check('5: the standard profile leaves them out too', card.followers === 2, card.followers);
counts = await profileMetrics(fan.id);
check('5: an account with nothing counts zero', counts.followers === 0 && counts.likes === 0, counts);
check('5: his messages stay off unless he turns them on', (await show(william, fan)).json.header.viewer.can_message === false && !(await rows('SELECT 1 AS ok FROM message_preferences WHERE user_id=?', william.id)).length);
await run("INSERT INTO message_preferences(user_id,mode) VALUES(?,'all')", william.id);
check('5: and open when he does', (await show(william, fan)).json.header.viewer.can_message === true && (await show(william, null)).json.header.viewer.can_message === false);
const plain = await profileHeader(await getProfileByHandle(fan.handle, william), william.id);
check('5: the same header works for an ordinary member', plain.handle === fan.handle && plain.portrait === null && plain.viewer.can_follow === true, plain);

// 6. Standard profile, unchanged
answer = await call(standard, null, { params: { account: william.handle } });
check('6: the existing profile address says nothing executive', answer.status === 200 && !/executive|designation|verification/.test(JSON.stringify(answer.json)), answer);

const ink = await stored(william, 'image/png');
answer = await get(william);
check('6: a signature must be able to be clear: a JPG is refused', (await put(william, answer.json.version, { signature: portrait })).status === 400);
check('6: his signature is saved and published', (await put(william, answer.json.version, { signature: ink })).status === 200 && (await publish(william, answer.json.version + 1)).status === 200 && (await slot(william, 'signature', null)).location === `https://files.test/social/${ink}`);
check('6: a profile saved without one simply has none', (await show(william, null)).json.executive.signature !== null && (await slot(kym, 'signature', null)).status === 404);

// 7. Storage cleanup. Every file above is far older than a day.
const loose = await stored(fan, 'image/png'), looseWilliam = await stored(william, 'image/png');
const kymPortrait = await stored(kym, 'image/webp');
check('7: Kym saves a portrait in a draft', (await put(kym, 1, { portrait: kymPortrait })).status === 200);
await run("INSERT INTO network_settings(key,value) VALUES(?,?)", `executive_profile.${fan.id}0`, JSON.stringify({ loose }));
for (let i = 0; i < 3; i += 1) await uploadAs(fan, 'image/jpeg');
check('7: cleanup keeps the published portrait and greeting', await kept(portrait) && await kept(greeting));
check('7: and the one only in a draft', await kept(kymPortrait));
check('7: and still removes abandoned files, his too', !await kept(loose) && !await kept(looseWilliam) && !await kept(video), globalThis.deletedFiles);
const refused = await deleteMedia({ id: william.id }, portrait).then(() => null, error => error.status);
check('7: a file in use can’t be deleted by hand', refused === 409 && await kept(portrait), refused);
answer = await get(william);
const replacement = await stored(william, 'image/png');
await put(william, answer.json.version, { portrait: replacement });
await uploadAs(fan, 'image/jpeg');
check('7: replacing it in the draft keeps the published one', await kept(portrait) && await kept(replacement));
await publish(william, answer.json.version + 1);
await uploadAs(fan, 'image/jpeg');
check('7: once replaced for visitors, the old one goes', !await kept(portrait) && await kept(replacement));

// 8. Taking it down, damage and deletion
answer = await publish(william, answer.json.version + 2, false);
check('8: unpublishing brings the standard profile back and keeps the draft', answer.status === 200 && (await show(william, null)).json.executive === null && answer.json.draft.portrait === replacement, answer);
check('8: each change is in the audit log, without an object number', (await rows("SELECT object_id FROM audit WHERE actor=? AND action LIKE 'executive_profile.%'", william.id)).every(row => row.object_id === null));
await run('UPDATE network_settings SET value=? WHERE key=?', `{broken ${kymPortrait}`, `executive_profile.${kym.id}`);
answer = await show(kym, null);
check('8: unreadable settings mean the standard profile, and the files stay', answer.status === 200 && answer.json.executive === null && (await uploadAs(fan, 'image/jpeg')).status === 201 && await kept(kymPortrait), answer);
await dbTransaction(() => removeExecutiveSettings(kym.id));
await deleteAllStoredMedia(kym.id);
check('8: deleting the account removes its settings and files', !await kept(kymPortrait) && !(await rows('SELECT 1 AS ok FROM network_settings WHERE key=?', `executive_profile.${kym.id}`)).length);

// 9. Both executives hold the owner role, as the real accounts do. The role opens neither one's profile to the other.
const engineer = await person('engineer', { role: 'owner', admin: true });
process.env[KYM] = String(engineer.id);
const versionOf = async who => (await get(who)).json.version;
const settingsOf = async who => (await rows('SELECT value FROM network_settings WHERE key=?', `executive_profile.${who.id}`))[0]?.value ?? null;
check('9: both start as owners, each with their own identity', (await get(william)).json.identity.slug === 'sir-william' && (await get(engineer)).json.identity.slug === 'kym-feltus');
const lab = await post(engineer, { format: 'reel' }), face = await stored(engineer, 'image/jpeg');
answer = await put(engineer, 0, { headline: 'I built the network you’re standing in.', portrait: face, collection: [lab] });
check('9: Kym saves and publishes as an owner', answer.status === 200 && (await publish(engineer, 1)).status === 200, answer);
answer = (await show(engineer, null)).json;
check('9: visitors see the engineer in platinum, with the design\'s full name', answer.executive?.identity.designation === 'ENGINEER / DEVELOPER' && answer.executive.identity.displayName === 'Kym Feltus' && answer.executive.identity.verification === 'platinum' && answer.executive.collection.title === 'Kym’s Lab' && answer.executive.collection.items[0]?.id === lab, answer);
const [account] = await rows('SELECT name,role,admin FROM users WHERE id=?', engineer.id);
check('9: the account keeps its own name, owner role and staff access', account.name === 'engineer' && account.role === 'owner' && Boolean(account.admin) && (await requireOwner(request('/x', { cookie: engineer.cookie }))).ok, account);
await publish(william, await versionOf(william));
for (const [name, who, other] of [['Sir William', william, engineer], ['Kym', engineer, william]]) {
  const before = await settingsOf(other), version = await versionOf(who);
  const refused = [];
  for (const extra of [{ user_id: other.id }, { userId: other.id }, { account: other.handle }, { handle: other.handle }, { slug: 'x' }]) {
    refused.push((await put(who, version, { headline: 'taken over' }, extra)).status);
    refused.push((await call(editor.POST, who, { method: 'POST', body: { version, published: false, ...extra } })).status);
    refused.push((await put(who, version, { headline: 'taken over', ...extra })).status);
  }
  check(`9: ${name} can't aim a save or a takedown at the other`, refused.every(status => status === 400), refused);
  const theirs = JSON.parse(before).draft;
  check(`9: ${name} can't use the other's portrait`, (await put(who, version, { portrait: theirs.portrait })).status === 403);
  const byAddress = await editor.PUT(request(`/api/social/executive?account=${other.handle}&user_id=${other.id}`, { method: 'PUT', cookie: who.cookie, body: { version, content: { headline: `${name} only` } } }));
  check(`9: naming the other in the address still saves ${name}'s own`, byAddress.status === 200 && (await get(who)).json.draft.headline === `${name} only`);
  check(`9: ${name} takes down only their own`, (await publish(who, version + 1, false)).status === 200 && (await show(who, null)).json.executive === null && (await slot(who, 'portrait', null)).status === 404 && (await show(other, null)).json.executive !== null);
  check(`9: the draft survives, and ${name} can publish again`, (await get(who)).json.draft.headline === `${name} only` && (await publish(who, version + 2)).status === 200 && (await show(who, null)).json.executive?.headline === `${name} only`);
  check(`9: nothing of the other's changed`, await settingsOf(other) === before);
}
await run('INSERT INTO blocks(user_id,blocked_id) VALUES(?,?)', engineer.id, foe.id);
check('9: Kym\'s blocks hold', (await show(engineer, foe)).json.executive === null && (await slot(engineer, 'portrait', foe)).status === 404);
await run('UPDATE users SET is_private=? WHERE id=?', dbBool(true), engineer.id);
check('9: Kym\'s private account shows only to followers', (await show(engineer, fan)).json.executive === null && (await slot(engineer, 'portrait', fan)).status === 404);
await follow(fan, engineer);
check('9: an approved follower sees it', (await show(engineer, fan)).json.executive?.identity.slug === 'kym-feltus');

// 10. Every member has the same banner: its likes come with the ordinary profile.
const member = await person('member'), shot = await post(member), kept2 = await post(member, { state: 'draft' });
for (const [who, id] of [[fan, shot], [admin, shot], [bot, shot], [fan, kept2]]) await like(who, id);
const card10 = async viewer => (await call(standard, viewer, { params: { account: member.handle } })).json;
answer = await card10(null);
check('10: likes count real people on published posts only', answer.likes === 2 && answer.can_view === true, answer);
check('10: nothing executive reaches an ordinary member', !/executive|designation|verification|emblem|signature|greeting|collection/.test(JSON.stringify(answer)) && (await show(member, null)).json.executive === null, answer);
await run('UPDATE users SET is_private=? WHERE id=?', dbBool(true), member.id);
check('10: a private account shows no likes to strangers', (await card10(null)).likes === null && (await card10(fan)).likes === null);
check('10: but does to its owner and followers', (await card10(member)).likes === 2 && (await follow(fan, member), (await card10(fan)).likes === 2));

// 11. The banner a member chooses: display mode, background, position, and photos that stay independent.
const { placePicture, shownMode, cleanChoices, initialsOf } = await load('lib/profile-look.ts');
const { removeLook } = await load('lib/profile-look-store.ts');
const { mediaForUser } = await load('lib/social.ts');
const { currentUser } = await load('lib/auth.ts');
const lookRoute = (await load('app/api/social/profile/look/route.ts')).PUT, pictureRoute = (await load('app/api/users/me/avatar/route.ts')).POST;
const owner11 = await person('look'), other = await person('lookother'), blockedOne = await person('lookblocked');
const lookOf = async viewer => (await call(standard, viewer, { params: { account: owner11.handle } })).json?.look;
const savePut = (who, body) => call(lookRoute, who, { method: 'PUT', body });
/** `show` is what the profile's own editor sends once the member shows the cover; the Account Center sends none. */
const uploadTo = async (who, kind, widths = [640, 1280, 2048], size = [2048, 1536], show = kind === 'cover') => {
  // A real WebP file, different each time: the site refuses one it cannot read.
  const webp = () => { const body = Buffer.from(token().slice(0, 40)), head = Buffer.from('RIFF0000WEBPVP8 0000'); head.writeUInt32LE(body.length + 12, 4); head.writeUInt32LE(body.length, 16); return Buffer.concat([head, body]); };
  const form = new FormData(), image = () => new File([webp()], 'a.webp', { type: 'image/webp' });
  form.set('kind', kind); form.set('file', image()); if (show) form.set('show', '1');
  for (const width of widths) { form.append('size', image()); form.append('size_width', String(width)); }
  if (widths.length) { form.set('width', String(size[0])); form.set('height', String(size[1])); }
  const response = await pictureRoute(new Request('http://localhost/api/users/me/avatar', { method: 'POST', headers: who ? { cookie: who.cookie } : {}, body: form }));
  return { status: response.status, json: await response.json() };
};
const idOf = url => url.split('/').pop();
const as = who => who ? currentUser(request('/x', { cookie: who.cookie })) : null;
const opens = async (url, who) => { try { return Boolean((await mediaForUser(idOf(url), await as(who))).row); } catch { return false; } };
const exists = async url => Boolean((await rows('SELECT 1 AS ok FROM social_media WHERE id=?', idOf(url))).length);

let look = await lookOf(null);
check('11: an account without photos gets Signature', shownMode(look) === 'signature' && look.background === 'obsidian', look);
await run('UPDATE users SET avatar_url=? WHERE id=?', 'https://example.test/old.jpg', owner11.id);
look = await lookOf(null);
check('11: an existing profile picture is kept and shown', look.picture.url === 'https://example.test/old.jpg' && (await rows('SELECT avatar_url FROM users WHERE id=?', owner11.id))[0].avatar_url === 'https://example.test/old.jpg', look);
check('11: nobody is put in Portrait without choosing it', look.mode === null && shownMode(look) === 'cover' && shownMode({ ...look, picture: { ...look.picture, width: 3000, height: 3000 } }) === 'cover', look);
check('11: only the signed-in member can save', (await savePut(null, { choices: {} })).status === 401 && (await uploadTo(null, 'avatar')).status === 401);
check('11: no request can name another account', (await savePut(owner11, { choices: {}, user_id: other.id })).status === 400);
check('11: a photo address cannot be set directly', (await savePut(owner11, { cover: 'https://example.test/x.jpg' })).status === 400 && (await savePut(owner11, { picture: '/x' })).status === 400);
await savePut(owner11, { choices: { mode: 'cover', background: 'velvet', initials: 'k<b>9!zz', portrait: { x: -5, y: 900, zoom: 99 }, cover: { x: 20, y: 'a', zoom: 2, whole: true }, extra: 1 } });
look = await lookOf(null);
check('11: choices are saved within their limits', look.mode === 'cover' && look.background === 'velvet' && look.initials === 'kb9' && look.portrait.x === 0 && look.portrait.y === 100 && look.portrait.zoom === 3 && look.cover.x === 20 && look.cover.y === 50 && look.cover.whole === true && !('extra' in look), look);
check('11: nobody else is changed', (await call(standard, null, { params: { account: other.handle } })).json.look.background === 'obsidian');

const first = await uploadTo(owner11, 'avatar'); look = await lookOf(null);
check('11: a new picture comes with its sizes', first.status === 200 && look.picture.url === first.json.avatar_url && look.picture.sizes.map(entry => entry.width).join() === '640,1280,2048' && look.picture.width === 2048 && look.cover_picture === null, look.picture);
check('11: visitors can open every size', (await Promise.all(look.picture.sizes.map(entry => opens(entry.url, null)))).every(Boolean) && await opens(look.picture.url, null));
const cover1 = await uploadTo(owner11, 'cover'); const withCover = await lookOf(null);
check('11: a cover leaves the profile picture alone', withCover.cover_picture.url === cover1.json.cover_url && withCover.picture.url === look.picture.url, withCover);
const second = await uploadTo(owner11, 'avatar'); const later = await lookOf(null);
check('11: a new profile picture leaves the cover alone', later.picture.url === second.json.avatar_url && later.cover_picture.url === cover1.json.cover_url && later.mode === 'cover');
check('11: replaced sizes are removed and cannot be opened', !(await exists(look.picture.sizes[0].url)) && !(await opens(look.picture.sizes[2].url, null)));
check('11: the replaced picture itself is not deleted', await exists(look.picture.url));
await savePut(owner11, { cover: 'picture', show_cover: true }); const same = await lookOf(null);
check('11: the profile picture can be used as the cover', same.cover_picture.url === later.picture.sizes[2].url && same.picture.url === later.picture.url && await opens(same.cover_picture.url, null), same);
await uploadTo(owner11, 'avatar'); const apart = await lookOf(null);
check('11: and stays the cover when the picture changes', apart.cover_picture.url === same.cover_picture.url && (await Promise.all(apart.cover_picture.sizes.map(entry => opens(entry.url, null)))).every(Boolean) && apart.picture.url !== same.picture.url, apart);
await savePut(owner11, { picture: null }); const bare = await lookOf(null);
check('11: removing the picture keeps the cover', bare.picture === null && bare.cover_picture.url === same.cover_picture.url && shownMode(bare) === 'cover');
await savePut(owner11, { cover: null });
check('11: without photos it is Signature again', shownMode(await lookOf(null)) === 'signature' && (await lookOf(null)).background === 'velvet');
const bad = [await uploadTo(owner11, 'avatar', [640], [0, 0]), await uploadTo(owner11, 'avatar', [1, 2, 3, 4, 5]), await uploadTo(owner11, 'avatar', [-4])];
check('11: wrong sizes are refused', bad.every(entry => entry.status === 400), bad);
await uploadTo(owner11, 'avatar', []);
check('11: a plain upload still works', (await lookOf(null)).picture.sizes.length === 0 && (await lookOf(null)).picture.url.startsWith('/api/social/media/'));
await uploadTo(owner11, 'avatar'); await uploadTo(owner11, 'cover'); await run('INSERT INTO blocks(user_id,blocked_id) VALUES(?,?)', owner11.id, blockedOne.id);
look = await lookOf(blockedOne);
check('11: someone blocked gets no cover and no choices', look.cover_picture === null && look.picture.sizes.length === 0 && look.mode === null, look);
await run('UPDATE users SET is_private=? WHERE id=?', dbBool(true), owner11.id);
const closed = (await call(standard, null, { params: { account: owner11.handle } })).json;
check('11: a private account shows its banner but not its likes or posts', closed.can_view === false && closed.likes === null && closed.look.cover_picture !== null);
check('11: another account cannot be shown through your own row', !JSON.stringify((await call(standard, null, { params: { account: other.handle } })).json.look).includes(idOf(closed.look.cover_picture.url)));
await run('UPDATE network_settings SET value=? WHERE key=?', '{broken', `profile_look.${owner11.id}`);
check('11: a damaged row still shows the photos', (await lookOf(null)).picture !== null && (await lookOf(null)).background === 'obsidian');
await removeLook(owner11.id);
check('11: deleting an account removes its choices', !(await rows('SELECT 1 AS ok FROM network_settings WHERE key=?', `profile_look.${owner11.id}`)).length);

// 12. Where photos go: never larger than they are, whatever the screen, shape or zoom.
const stages = [[320, 300], [390, 341], [390, 187], [460, 402], [700, 603], [1048, 518], [1048, 343]], photos = [[200, 200], [512, 512], [1536, 2048], [2048, 1280], [3000, 400], [340, 1800]];
let grown = 0, gaps = 0;
for (const [width, height] of stages) for (const [w, h] of photos) for (const zoom of [1, 1.7, 3]) for (const whole of [false, true]) for (const mode of ['portrait', 'cover']) for (const x of [0, 50, 100]) {
  const { box, image } = placePicture({ width, height }, { width: w, height: h }, { x, y: x, zoom, whole }, mode);
  if (image.width > w + .01 || Math.abs(image.width / image.height - w / h) > .001) grown += 1;
  if (box.left < -.01 || box.top < -.01 || box.left + box.width > width + .01 || box.top + box.height > height + .01 || image.left > .01 || image.top > .01 || image.left + image.width < box.width - .01 || image.top + image.height < box.height - .01) gaps += 1;
}
check('12: no photo is enlarged or stretched', grown === 0, grown);
check('12: every photo fills its place without gaps', gaps === 0, gaps);
const wide = placePicture({ width: 390, height: 341 }, { width: 1536, height: 2048 }, { x: 50, y: 30, zoom: 1 }, 'portrait');
check('12: a portrait is full width on a phone', wide.box.width === 390 && wide.box.height === 341, wide);
const tiny = { ...cleanChoices({ mode: 'portrait' }), picture: { url: 'x', width: 200, height: 200, sizes: [] }, cover_picture: null };
check('12: a small photo is shown in a circle', shownMode(tiny) === 'cover' && shownMode({ ...tiny, picture: { ...tiny.picture, width: 800, height: 900 } }) === 'portrait');
check('12: initials come from the name or the member', initialsOf({ initials: '' }, 'Ana de la Cruz') === 'AC' && initialsOf({ initials: '' }, 'Biscuit') === 'B' && initialsOf({ initials: 'abc' }, 'X') === 'ABC');

// 13. Covers could be saved long before any profile showed them. Each stays hidden until its member shows it.
const { createMedia } = await load('lib/social.ts');
const accountCenter = (await load('app/api/account-center/profile/route.ts')).PATCH;
const keeper = await person('keeper'), stranger = await person('stranger'), follower = await person('follower'), shut = await person('shut');
const cardOf = async (who, viewer) => { const got = await call(standard, viewer, { params: { account: who.handle } }); return { status: got.status, ...got.json }; };
const [{ id: keeperIdentity }] = await rows('SELECT id FROM identity_users WHERE legacy_user_id=?', keeper.id);
const old = (await createMedia({ id: keeper.id }, new File([Buffer.from([0xff, 0xd8]), Buffer.from([0xff, 0xd9])], 'old.jpg', { type: 'image/jpeg' }))).url;
await run("INSERT INTO social_profiles(user_id,avatar_url,cover_url,bio,website_url,is_private,updated_at) VALUES(?,'',?,'','',?,1)", keeperIdentity, old, dbBool(false));
await follow(follower, keeper); await run('INSERT INTO blocks(user_id,blocked_id) VALUES(?,?)', keeper.id, shut.id);
/** Nobody else is told about the cover or can open its file; the member can do both. */
const isHidden = async url => {
  for (const viewer of [null, stranger, follower, shut, admin]) {
    const seen = await cardOf(keeper, viewer);
    if (seen.status !== 200 || seen.look.cover_picture !== null || 'hidden_cover' in seen.look || JSON.stringify(seen).includes(idOf(url))) return false;
    if (url.startsWith('/') && await opens(url, viewer)) return false;
  }
  const mine = (await cardOf(keeper, keeper)).look;
  return mine.cover_picture === null && mine.hidden_cover?.url === url && (!url.startsWith('/') || await opens(url, keeper));
};
const isShown = async url => (await cardOf(keeper, null)).look.cover_picture?.url === url && !('hidden_cover' in (await cardOf(keeper, keeper)).look) && await opens(url, null);
check('13: a cover from before is hidden, and its member is told', await isHidden(old));
await savePut(keeper, { choices: { mode: 'cover', background: 'rose' } });
check('13: choosing Cover and a background does not show it', await isHidden(old) && (await cardOf(keeper, null)).look.background === 'rose');
await uploadTo(keeper, 'avatar');
check('13: nor does a new profile picture', await isHidden(old));
answer = await call(accountCenter, keeper, { method: 'PATCH', body: { full_name: 'keeper', bio: 'hello', cover_url: old } });
check('13: nor does saving the Account Center form, which sends the cover back', answer.status === 200 && await isHidden(old), answer);
const refusals = [[await savePut(null, { show_cover: old }), 401], [await savePut(keeper, { show_cover: true }), 400], [await savePut(keeper, { show_cover: old, cover: null }), 400], [await savePut(keeper, { show_cover: '' }), 409], [await savePut(keeper, { cover: 'picture', show_cover: old }), 400], [await savePut(null, { show_cover: false }), 401], [await savePut(keeper, { show_cover: 'https://example.test/other.jpg' }), 409], [await savePut(stranger, { show_cover: old }), 409]];
check('13: it takes the member, and the very cover they have', refusals.every(([got, status]) => got.status === status) && await isHidden(old), refusals);
answer = await savePut(keeper, { choices: { mode: 'cover' }, show_cover: old });
check('13: showing it makes it public', answer.status === 200 && answer.json.look.cover_picture?.url === old && await isShown(old), answer);
check('13: but not across a block', (await cardOf(keeper, shut)).look.cover_picture === null);
check('13: and is in the audit log', (await rows("SELECT 1 AS ok FROM audit WHERE actor=? AND action='profile.cover_shown'", keeper.id)).length === 1);
const quiet = (await uploadTo(keeper, 'cover', undefined, undefined, false)).json.cover_url;
const quietSizes = (await cardOf(keeper, keeper)).look.hidden_cover?.sizes || [];
check('13: a cover saved in the Account Center is hidden in every size', await isHidden(quiet) && quietSizes.length === 3 && !(await Promise.all(quietSizes.map(size => opens(size.url, null)))).some(Boolean), quietSizes);
check('13: and the one it replaced is closed again', !await opens(old, null));
await savePut(keeper, { show_cover: quiet });
check('13: showing it opens every size', await isShown(quiet) && (await Promise.all(quietSizes.map(size => opens(size.url, null)))).every(Boolean));
await call(accountCenter, keeper, { method: 'PATCH', body: { full_name: 'keeper', cover_url: 'https://example.test/typed.jpg' } });
check('13: an address typed in the Account Center is hidden', await isHidden('https://example.test/typed.jpg') && !await opens(quiet, null));
const fromEditor = (await uploadTo(keeper, 'cover')).json.cover_url;
check('13: a cover shown in the profile editor is public', await isShown(fromEditor));
await run('UPDATE network_settings SET value=? WHERE key=?', '{broken', `profile_look.${keeper.id}`);
check('13: if the choice cannot be read, the cover is hidden', (await cardOf(keeper, null)).look.cover_picture === null && !await opens(fromEditor, null));
await savePut(keeper, { cover: null });
check('13: a removed cover is gone for its member too', !('hidden_cover' in (await cardOf(keeper, keeper)).look) && (await cardOf(keeper, keeper)).look.cover_picture === null);

// 14. The Live room's profile card reads the same address. Its likes and banner are extras: without them it still shows.
const { optional } = await load('lib/profile-header.ts');
check('14: an extra that fails or never answers is left out', await optional('test', async () => { throw new Error('no'); }) === undefined && await optional('test', () => new Promise(() => {}), 20) === undefined && await optional('test', async () => 0) === 0);
const without = async (table, work) => { await run(`ALTER TABLE ${table} RENAME TO ${table}_away`); try { return await work(); } finally { await run(`ALTER TABLE ${table}_away RENAME TO ${table}`); } };
const star = await person('star'), locked = await person('locked'), starPost = await post(star);
await like(fan, starPost); await follow(follower, star); await follow(follower, locked); await post(locked);
await run('UPDATE users SET is_private=? WHERE id=?', dbBool(true), locked.id); await run('INSERT INTO blocks(user_id,blocked_id) VALUES(?,?)', star.id, shut.id);
/** Everything LiveProfileCard and its Follow button use. */
const isWhole = card => card.status === 200 && card.handle === star.handle && card.name === 'star' && card.followers === 1 && card.posts === 1 && typeof card.avatar === 'string' && card.is_me === false && card.private === false && card.can_view === true && typeof card.following === 'boolean' && typeof card.follow_request_pending === 'boolean';
answer = await cardOf(star, follower);
check('14: the card with everything working', isWhole(answer) && answer.following === true && answer.likes === 1 && answer.look.background === 'obsidian', answer);
await without('actions', async () => {
  const card = await cardOf(star, follower);
  check('14: without likes the profile and banner show', isWhole(card) && !('likes' in card) && card.look.background === 'obsidian', card);
});
await without('network_settings', async () => {
  const card = await cardOf(star, follower), closedCard = await cardOf(locked, stranger), across = await cardOf(star, shut);
  check('14: without the banner the profile and likes show', isWhole(card) && card.likes === 1 && !('look' in card), card);
  check('14: a private account stays private', closedCard.status === 200 && closedCard.can_view === false && closedCard.likes === null && !('look' in closedCard), closedCard);
  check('14: and a block holds', across.can_view === false && across.likes === null && !('look' in across), across);
});
await without('blocks', async () => check('14: a failed check of who may see it is never skipped', (await cardOf(star, follower)).status >= 400));
check('14: all of it is back afterwards', isWhole(await cardOf(star, follower)) && (await cardOf(star, follower)).likes === 1);

// 15. A cover can be hidden again without losing it, what replaces a shown cover starts hidden, and no copy stays open.
const social = (await load('app/api/social/[...path]/route.ts')).GET;
const fetched = async (url, who) => { const response = await social(request(url, { cookie: who?.cookie }), { params: Promise.resolve({ path: ['media', idOf(url)] }) }); return { status: response.status, cache: response.headers.get('cache-control') }; };
const everyFile = async url => { const { look: mine } = await cardOf(keeper, keeper), picture = mine.cover_picture || mine.hidden_cover; return picture?.url === url ? [url, ...picture.sizes.map(size => size.url)] : []; };
const allClosed = async files => { for (const viewer of [null, stranger, follower, shut, admin]) for (const url of files) if ((await fetched(url, viewer)).status !== 404) return false; return true; };
const hides = async () => (await rows("SELECT 1 AS ok FROM audit WHERE actor=? AND action='profile.cover_hidden'", keeper.id)).length;
const one = (await uploadTo(keeper, 'cover')).json.cover_url, oneFiles = await everyFile(one), hidesBefore = await hides();
let sent = [];
for (const url of oneFiles) for (const viewer of [null, follower, keeper]) sent.push(await fetched(url, viewer));
check('15: a shown cover opens in all four files, and no browser keeps a copy', oneFiles.length === 4 && await isShown(one) && sent.every(file => file.status === 200 && file.cache === 'private, no-store'), sent);
await uploadTo(keeper, 'avatar'); // The damaged row above lost the sizes of the first one.
const face15 = (await cardOf(keeper, null)).look.picture;
sent = [await fetched(face15.url, null), await fetched(face15.url, keeper), await fetched(face15.sizes[0].url, null), await fetched(face15.sizes[0].url, keeper)];
check('15: profile pictures are kept by browsers as before', sent.every(file => file.status === 200 && file.cache === 'private, max-age=300'), sent);
await savePut(stranger, { show_cover: false });
check('15: nobody else can hide it', await isShown(one) && await hides() === hidesBefore);
answer = await savePut(keeper, { show_cover: false });
check('15: its member hides it', answer.status === 200 && answer.json.look.cover_picture === null && answer.json.look.hidden_cover?.url === one && await isHidden(one), answer);
check('15: the original and every size close at once, staff included', await allClosed(oneFiles));
check('15: nothing is deleted, and its member still opens every file', (await Promise.all(oneFiles.map(exists))).every(Boolean) && (await Promise.all(oneFiles.map(url => fetched(url, keeper)))).every(file => file.status === 200 && file.cache === 'private, no-store'));
await savePut(keeper, { show_cover: false });
check('15: hiding is in the audit log, once', await hides() === hidesBefore + 1);
await savePut(keeper, { choices: { mode: 'cover', background: 'midnight', cover: { x: 10, y: 20, zoom: 2, whole: false } } });
await savePut(keeper, { show_cover: one });
check('15: it can be shown again, as it was', await isShown(one) && (await Promise.all(oneFiles.map(url => opens(url, null)))).every(Boolean) && (await cardOf(keeper, null)).look.cover.zoom === 2);

const two = (await uploadTo(keeper, 'cover', undefined, undefined, false)).json.cover_url, twoFiles = await everyFile(two);
check('15: a cover put in place of a shown one is hidden in every size', twoFiles.length === 4 && await isHidden(two) && await allClosed(twoFiles));
check('15: and the one it replaced is closed too', await allClosed(oneFiles));
await savePut(keeper, { show_cover: two });
await savePut(keeper, { cover: 'picture' });
let mine15 = (await cardOf(keeper, keeper)).look;
check('15: using the profile picture instead does not show it either', (await cardOf(keeper, null)).look.cover_picture === null && mine15.hidden_cover?.url === face15.sizes[2].url && await allClosed(twoFiles), mine15);
await uploadTo(keeper, 'avatar');
check('15: once it is no longer the picture, that hidden cover is closed', await allClosed([face15.sizes[2].url, face15.sizes[0].url]) && await opens(face15.sizes[2].url, keeper));
await savePut(keeper, { cover: 'picture', show_cover: true });
mine15 = (await cardOf(keeper, keeper)).look;
check('15: and it is shown when the member says so', mine15.cover_picture?.url === mine15.picture.sizes[2].url && !('hidden_cover' in mine15), mine15);

const three = (await uploadTo(keeper, 'cover')).json.cover_url, threeFiles = await everyFile(three);
const type = cover_url => call(accountCenter, keeper, { method: 'PATCH', body: { full_name: 'keeper', cover_url } });
await type(three);
check('15: saving the Account Center form leaves a shown cover shown', await isShown(three));
await type(''); await type(three);
check('15: a shown cover taken away there and put back is hidden', await isHidden(three) && !await opens(three, null));

const published = await post(keeper);
await run('UPDATE social_details SET media=? WHERE record_id=?', idOf(three), published);
sent = await fetched(three, null);
check('15: a hidden cover its member also posted stays open through the post', sent.status === 200 && sent.cache === 'private, max-age=300' && (await cardOf(keeper, null)).look.cover_picture === null && await allClosed(threeFiles.slice(1)), sent);
await run("UPDATE records SET state='hidden' WHERE id=?", published);
check('15: and closes with it', await allClosed([three]));

const blobFile = await stored(keeper, 'image/jpeg');
await type(`/api/social/media/${blobFile}`);
answer = await savePut(keeper, { show_cover: `/api/social/media/${blobFile}` });
check('15: a file opened by a long-lived link is not accepted as a shown cover', answer.status === 400 && (await cardOf(keeper, null)).look.cover_picture === null && await allClosed([`/api/social/media/${blobFile}`]), answer);

// 16. The video library's addresses open its own files only. They are no way to a member's hidden cover, for staff either.
const library = { staff: (await load('app/api/admin/live-catalog/media/[id]/route.ts')).GET, visitors: (await load('app/api/live/catalog/media/[id]/route.ts')).GET };
const fromLibrary = async (route, url, who, headers = {}) => { const response = await library[route](request('/api/x', { cookie: who?.cookie, headers }), { params: Promise.resolve({ id: idOf(url) }) }); return { status: response.status, cache: response.headers.get('cache-control'), size: (await response.arrayBuffer()).byteLength }; };
const videos = await load('app/api/admin/live-catalog/route.ts'), oneVideo = await load('app/api/admin/live-catalog/[id]/route.ts'), addFile = (await load('app/api/admin/live-catalog/upload/route.ts')).POST;
const inLibrary = url => `/api/live/catalog/media/${idOf(url)}`;
const addVideo = (who, fields) => call(videos.POST, who, { method: 'POST', body: { title: 'Show', category: 'Culture', source: 'https://example.test/show.mp4', status: 'hidden', ...fields } });
const editVideo = (who, id, body, method = 'PATCH') => call(oneVideo[method], who, { method, body, params: { id: String(id) } });
/** The smallest files the site can read as a video and a picture. */
const SAMPLE_VIDEO = Buffer.from('\0\0\0\x0cftypisom\0\0\0\x10moov\0\0\0\x08mvhd', 'latin1'), SAMPLE_PICTURE = Buffer.from('RIFF\x0c\0\0\0WEBPVP8 \0\0\0\0', 'latin1');
const uploadFile = async (who, kind) => { const form = new FormData(); form.set('kind', kind); form.set('file', new File([kind === 'video' ? SAMPLE_VIDEO : SAMPLE_PICTURE], 'x', { type: kind === 'video' ? 'video/mp4' : 'image/webp' })); return (await (await addFile(new Request('http://localhost/api/x', { method: 'POST', headers: { cookie: who.cookie }, body: form }))).json()).url; };
const countVideos = async () => Number((await rows('SELECT COUNT(*) AS n FROM live_catalog_videos'))[0].n);
const shutInLibrary = async files => { for (const url of files) { const seen = [await fromLibrary('staff', url, admin), await fromLibrary('staff', url, william), await fromLibrary('staff', url, producer), await fromLibrary('staff', url, stranger), await fromLibrary('staff', url, null), await fromLibrary('visitors', url, admin), await fromLibrary('visitors', url, null)].map(item => item.status).join(); if (seen !== '404,404,403,403,401,404,404') return seen; } return true; };

const four = (await uploadTo(keeper, 'cover', undefined, undefined, false)).json.cover_url, fourFiles = await everyFile(four);
answer = await shutInLibrary(fourFiles);
check('16: staff cannot open a hidden cover through the video library, in any size', fourFiles.length === 4 && answer === true, answer);
answer = await shutInLibrary([one, two, three]);
check('16: nor one that was replaced', answer === true && (await Promise.all([one, two, three].map(exists))).every(Boolean), answer);
const before16 = await countVideos();
sent = [await addVideo(admin, { thumbnailUrl: inLibrary(four), status: 'active' }), await addVideo(admin, { source: inLibrary(four), status: 'active' }), await addVideo(william, { thumbnailUrl: inLibrary(fourFiles[1]) }), await addVideo(admin, { thumbnailUrl: inLibrary(two) })];
check('16: staff cannot put a member\'s cover in the library', sent.every(item => item.status === 403) && await countVideos() === before16, sent);
const bareVideo = (await addVideo(admin, {})).json.item;
sent = [await editVideo(admin, bareVideo.id, { thumbnailUrl: inLibrary(four), status: 'active' }), await editVideo(admin, bareVideo.id, { source: inLibrary(four), status: 'active' })];
check('16: nor by editing a video', sent.every(item => item.status === 403) && await shutInLibrary(fourFiles) === true, sent);
await run('UPDATE live_catalog_videos SET thumbnail_url=?,is_active=?,status=? WHERE id=?', inLibrary(four), dbBool(true), 'active', bareVideo.id);
answer = await shutInLibrary(fourFiles);
check('16: one listed before this rule stays closed', answer === true, answer);
await run("UPDATE live_catalog_videos SET thumbnail_url='' WHERE id=?", bareVideo.id);

const ownCover = (await uploadTo(admin, 'cover', undefined, undefined, false)).json.cover_url;
check('16: a staff member\'s own hidden cover opens for them alone', (await fromLibrary('staff', ownCover, admin)).status === 200 && (await fromLibrary('staff', ownCover, william)).status === 404 && (await fromLibrary('visitors', ownCover, null)).status === 404);

const records = (await load('app/api/records/route.ts')).POST, socialPut = (await load('app/api/social/[...path]/route.ts')).PUT;
const theirs = await post(stranger, { state: 'draft', format: 'photo' }), naming = { format: 'photo', media_ids: [idOf(four)] };
sent = [await call(socialPut, stranger, { method: 'PUT', body: { title: '', body: 'x', extra: naming }, params: { path: ['drafts', String(theirs)] } }), await call(records, stranger, { method: 'POST', body: { kind: 'post', title: 't', body: 'b', visibility: 'public', state: 'published', extra: naming } })];
check('16: another member cannot attach a hidden cover', sent.every(item => item.status === 403), sent);
await run("UPDATE records SET state='published',extra=? WHERE id=?", JSON.stringify(naming), theirs); await run('UPDATE social_details SET media=? WHERE record_id=?', idOf(four), theirs);
check('16: and a post of theirs that already names it does not open it', await allClosed(fourFiles) && await opens(four, keeper));

const thumb = await uploadFile(admin, 'thumbnail'), clip = await uploadFile(admin, 'video');
sent = [await fromLibrary('staff', thumb, admin), await fromLibrary('staff', clip, admin, { range: 'bytes=2-5' }), await fromLibrary('visitors', thumb, null)];
check('16: staff preview what they uploaded before saving, and visitors do not', sent.map(item => item.status).join() === '200,206,404' && sent[0].size === SAMPLE_PICTURE.length && sent[1].size === 4 && sent[0].cache === 'private, max-age=300', sent);
const show16 = (await addVideo(admin, { source: clip, thumbnailUrl: thumb })).json.item;
sent = [await fromLibrary('staff', thumb, william), await fromLibrary('staff', clip, william), await fromLibrary('visitors', thumb, null), await fromLibrary('visitors', clip, null)];
check('16: a saved draft opens for all staff and no visitor', sent.map(item => item.status).join() === '200,200,404,404', sent);
answer = await editVideo(william, show16.id, { title: 'New title', thumbnailUrl: thumb, source: clip, status: 'active' });
sent = [await fromLibrary('visitors', thumb, null), await fromLibrary('visitors', clip, null, { range: 'bytes=0-3' }), await fromLibrary('staff', clip, admin)];
check('16: another staff member can edit and publish it, and everyone sees it', answer.status === 200 && answer.json.item.title === 'New title' && sent.map(item => item.status).join() === '200,206,200' && sent[0].cache === 'public, max-age=300', [answer, sent]);
const reuse = await addVideo(william, { thumbnailUrl: thumb }), swap = await uploadFile(william, 'thumbnail');
answer = await editVideo(william, show16.id, { thumbnailUrl: swap });
check('16: a picture the library already uses can be used again, and replaced', reuse.status === 201 && answer.status === 200 && (await fromLibrary('visitors', swap, null)).status === 200 && await exists(thumb), [reuse, answer]);
await editVideo(admin, show16.id, { archived: true });
check('16: an archived video closes for visitors and stays for staff', (await fromLibrary('visitors', clip, null)).status === 404 && (await fromLibrary('staff', clip, william)).status === 200);
answer = await editVideo(admin, show16.id, undefined, 'DELETE');
check('16: deleting it deletes its files', answer.status === 200 && !await exists(clip) && !await exists(swap) && await exists(thumb), answer);
const recording = new FormData(); for (const [name, value] of Object.entries({ id: crypto.randomUUID(), extension: 'webm', title: 'Replay', durationLabel: '1:00' })) recording.set(name, value);
recording.set('thumbnail', new File([Buffer.from([0xff, 0xd8, 0xff, 0xd9])], 'x.jpg', { type: 'image/jpeg' }));
answer = await (await load('app/api/owner/recordings/route.ts')).POST(new Request('http://localhost/api/x', { method: 'POST', headers: { cookie: william.cookie }, body: recording })); const replay = await answer.json();
check('16: publishing a recorded live with its picture still works', answer.status === 201 && (await fromLibrary('visitors', replay.item.thumbnailUrl, null)).status === 200, replay);
check('16: and covers and profile pictures were untouched by all of it', (await Promise.all(fourFiles.map(exists))).every(Boolean) && (await cardOf(keeper, keeper)).look.hidden_cover?.url === four && await opens((await cardOf(keeper, null)).look.picture.url, null));

// 17. The banner picture, kept like the portrait, and a profile without a greeting
await run('UPDATE users SET is_private=? WHERE id=?', dbBool(false), engineer.id);
const pair = [[william, 'william'], [engineer, 'engineer']], drafts = async (who, content) => put(who, await versionOf(who), content), goLive = async who => publish(who, await versionOf(who));
for (const [who] of pair) { await drafts(who, { banner: null, greeting: null }); await goLive(who); }
const bare17 = await Promise.all(pair.map(([who]) => show(who, null)));
check('17: without a banner or greeting, a profile says so and serves neither', bare17.every(({ json }) => json.executive.banner === null && json.executive.greeting === null) && (await Promise.all(pair.flatMap(([who]) => ['banner', 'greeting'].map(name => slot(who, name, null))))).every(item => item.status === 404), bare17);
const signs = {}, art = {};
for (const [who, name] of pair) { art[name] = await stored(who, 'image/png'); signs[name] = await stored(who, 'image/png'); }
const noise = await stored(william, 'audio/mpeg'), film = await stored(william, 'video/mp4');
check('17: each executive is refused the other\'s banner and signature', (await Promise.all([[william, { banner: art.engineer }], [engineer, { banner: art.william }], [william, { signature: signs.engineer }], [engineer, { signature: signs.william }]].map(([who, content]) => drafts(who, content)))).every(item => item.status === 403));
check('17: a banner must be a picture', (await drafts(william, { banner: noise })).status === 400 && (await drafts(william, { banner: film })).status === 400 && (await drafts(william, { banner: '/assets/x.png' })).status === 400);
check('17: nobody else can set one', (await Promise.all([admin, producer, otherOwner, fan].map(who => put(who, 0, { banner: art.william })))).every(item => item.status === 403) && (await put(null, 0, { banner: art.william })).status === 401);
for (const [who, name] of pair) check(`17: ${name} saves a banner and signature`, (await drafts(who, { banner: art[name], signature: signs[name] })).status === 200);
const closedTo = async (id, viewers) => (await Promise.all(viewers.map(who => mediaForUser(id, who && { id: who.id, admin: Boolean(who === admin), role: who === admin ? 'admin' : 'member' }).then(() => 200, error => error.status)))).every(code => code === 404);
check('17: a draft banner is shown to nobody else, staff and the other executive included', (await show(william, null)).json.executive.banner === null && (await slot(william, 'banner', null)).status === 404 && await closedTo(art.william, [null, fan, admin, engineer]) && await closedTo(art.engineer, [null, fan, admin, william]));
check('17: its owner can preview it', Boolean((await mediaForUser(art.william, { id: william.id })).link));
for (const [who, name] of pair) {
  await goLive(who); const seen = (await show(who, null)).json.executive;
  check(`17: once published, ${name}'s own banner and signature are served`, seen.banner === `/api/social/accounts/${who.handle}/executive/banner?v=${art[name]}` && (await slot(who, 'banner', null)).location === `https://files.test/social/${art[name]}` && (await slot(who, 'signature', null)).location === `https://files.test/social/${signs[name]}`, seen);
}
check('17: a blocked member does not get it', (await slot(william, 'banner', foe)).status === 404);
await uploadAs(fan, 'image/jpeg');
check('17: cleanup keeps banners in use, and they can\'t be deleted by hand', await kept(art.william) && await kept(art.engineer) && await deleteMedia({ id: william.id }, art.william).then(() => 0, error => error.status) === 409);
await run('UPDATE network_settings SET value=? WHERE key=?', JSON.stringify({ version: 1, draft: { headline: 'Old', portrait: null, signature: null, greeting: null, collection: [] }, published: { headline: 'Old', portrait: null, signature: null, greeting: null, collection: [] }, updated: 1 }), `executive_profile.${engineer.id}`);
answer = await show(engineer, null);
check('17: settings saved before banners existed still work', answer.json.executive.headline === 'Old' && answer.json.executive.banner === null && (await drafts(engineer, { headline: 'New' })).status === 200, answer);
await publish(william, await versionOf(william), false);
check('17: taking the profile down closes the banner', (await slot(william, 'banner', null)).status === 404);

// 18. Kym manages Sir William's profile and welcome post, signed in as Kym. One way, nothing else of his, and the log names Kym.
const managedRoute = await load('app/api/social/executive/managed/route.ts'), managedFile = (await load('app/api/social/executive/managed/media/[id]/route.ts')).GET, managedPost = await load('app/api/social/executive/managed/welcome/route.ts');
const uploadPass = (await load('app/api/social/media/upload/route.ts')).POST;
const mGet = who => call(managedRoute.GET, who), mPut = (who, version, content, more = {}) => call(managedRoute.PUT, who, { method: 'PUT', body: { version, content, ...more } }), mPublish = (who, version, published = true, more = {}) => call(managedRoute.POST, who, { method: 'POST', body: { version, published, ...more } });
const mFile = (who, id) => call(managedFile, who, { params: { id } }), mWelcome = (who, body) => body ? call(managedPost.PUT, who, { method: 'PUT', body }) : call(managedPost.GET, who);
const words = { title: 'WELCOME TO SIR. NETWORK.', body: "I'm Sir William.\n\nWelcome to the family.", pinned: true };
const logged = async who => (await rows('SELECT action FROM audit WHERE actor=? ORDER BY id', who.id)).map(row => row.action);
const everything = async who => [(await mGet(who)).status, (await mPut(who, 0, { headline: 'x' })).status, (await mPublish(who, 0)).status, (await mFile(who, art.william)).status, (await mWelcome(who)).status, (await mWelcome(who, words)).status, (await uploadAs(who, 'image/png', 'managed-executive')).status];
await drafts(william, { headline: 'His own', portrait: null, signature: null, banner: art.william, collection: [] });
const his = await settingsOf(william), posted = async () => Number((await rows("SELECT COUNT(*) AS n FROM records WHERE owner=? AND kind='post'", william.id))[0].n), postsBefore = await posted();
check('18: signed out, everything answers 401', (await everything(null)).every(status => status === 401));
for (const [name, who] of Object.entries({ admin, producer, otherOwner, fan, 'Sir William': william })) { const got = await everything(who); check(`18: ${name} can't use it`, got.every(status => status === 403), got); }
for (const value of ['admin', 'member', '']) { await role(engineer, value); const got = await everything(engineer); check(`18: Kym's designation without the owner role ("${value}") opens nothing`, got.every(status => status === 403), got); }
await role(engineer, 'owner');
process.env[KYM] = String(kym.id); check('18: an owner who is not the verified Kym is refused', (await everything(engineer)).every(status => status === 403)); process.env[KYM] = String(engineer.id);
await run("UPDATE identity_users SET account_status='suspended' WHERE legacy_user_id=?", engineer.id); check('18: suspended, Kym is refused', (await everything(engineer)).every(status => status === 403)); await run("UPDATE identity_users SET account_status='active' WHERE legacy_user_id=?", engineer.id);
await role(william, 'admin'); check('18: while his identity is not verified, nothing can be changed for him', (await everything(engineer)).every(status => status === 409)); await role(william, 'owner');
check('18: none of that changed anything', await settingsOf(william) === his && await posted() === postsBefore);

const own18 = await settingsOf(engineer);
answer = await mGet(engineer);
check('18: Kym reads his draft', answer.status === 200 && answer.json.identity.slug === 'sir-william' && answer.json.draft.headline === 'His own', answer);
for (const extra of [{ user_id: fan.id }, { account: fan.handle }, { slug: 'kym-feltus' }]) check(`18: another account can't be named (${Object.keys(extra)[0]})`, (await mPut(engineer, answer.json.version, { headline: 'x' }, extra)).status === 400 && (await mPublish(engineer, answer.json.version, true, extra)).status === 400);
answer = await uploadAs(engineer, 'image/png', 'managed-executive');
const [booked] = await rows('SELECT owner,pathname FROM social_files WHERE id=?', answer.json.id);
check('18: a picture Kym uploads for him belongs to his account', answer.status === 201 && Number(booked.owner) === william.id, booked);
const pass = who => call(uploadPass, who, { method: 'POST', body: { type: 'blob.generate-client-token', payload: { pathname: booked.pathname, callbackUrl: 'https://x.test', clientPayload: null, multipart: false } } });
const passes = []; for (const who of [engineer, william, otherOwner, admin, fan]) passes.push((await pass(who)).json);
check('18: only Kym and he can send that file', passes.slice(2).every(json => /no longer available/.test(JSON.stringify(json))) && passes.slice(0, 2).every(json => !/no longer available/.test(JSON.stringify(json))), passes);
const face18 = answer.json.id, sign18 = await stored(william, 'image/png'), secret18 = await stored(william, 'image/png');
check('18: a file no draft holds yet is closed to Kym', (await mFile(engineer, face18)).status === 404);
let version18 = (await mGet(engineer)).json.version;
check('18: Kym\'s own picture is refused for him', (await mPut(engineer, version18, { portrait: face })).status === 403);
answer = await mPut(engineer, version18, { headline: 'Host of Sunday Night Live', portrait: face18, signature: sign18 });
check('18: Kym saves his draft', answer.status === 200 && (await get(william)).json.draft.portrait === face18, answer);
check('18: and sees its pictures, but no other file of his', (await mFile(engineer, face18)).status === 302 && (await mFile(engineer, sign18)).status === 302 && (await mFile(engineer, secret18)).status === 404 && await closedTo(secret18, [engineer]));
check('18: the draft is not public yet', (await show(william, null)).json.executive === null);
check('18: an old version is refused', (await mPut(engineer, version18, { headline: 'late' })).status === 409);
check('18: Kym publishes it', (await mPublish(engineer, answer.json.version)).status === 200);
answer = (await show(william, null)).json;
check('18: visitors see it as his, in gold', answer.executive?.identity.designation === 'NETWORK OWNER' && answer.executive.headline === 'Host of Sunday Night Live' && (await slot(william, 'portrait', null)).location === `https://files.test/social/${(booked.pathname).replace('social/', '')}`, answer);
check('18: his own editor still works', (await drafts(william, { headline: 'Changed by him' })).status === 200 && (await mGet(engineer)).json.draft.headline === 'Changed by him');
check('18: he still can\'t open Kym\'s', (await put(william, await versionOf(william), { portrait: face })).status === 403 && await settingsOf(engineer) === own18);

check('18: there is no welcome post yet', (await mWelcome(engineer)).json.post === null);
for (const bad of [{ ...words, title: '' }, { ...words, body: '' }, { ...words, pinned: 'yes' }]) check('18: a welcome post needs its words and a yes or no', (await mWelcome(engineer, bad)).status === 400);
answer = await mWelcome(engineer, words);
const wid = answer.json.post?.id, [record] = await rows('SELECT owner,title,visibility,state FROM records WHERE id=?', wid);
check('18: Kym posts and pins it as him', answer.status === 200 && answer.json.post.pinned && Number(record.owner) === william.id && record.visibility === 'public' && record.state === 'published' && await posted() === postsBefore + 1, [answer, record]);
const his18 = async () => (await call((await load('app/api/social/accounts/[account]/posts/route.ts')).GET, null, { params: { account: william.handle } })).json.items;
check('18: it comes first on his profile, with his look', (await his18())[0].id === wid && (await his18())[0].welcome?.pinned === true && (await his18())[0].welcome.designation === 'NETWORK OWNER');
answer = await mWelcome(engineer, { ...words, body: 'New words' });
check('18: saving again changes that post and adds none', answer.json.post.id === wid && answer.json.post.body === 'New words' && await posted() === postsBefore + 1, answer);
check('18: Kym unpins and pins it', (await mWelcome(engineer, { ...words, pinned: false })).json.post.pinned === false && (await mWelcome(engineer, words)).json.post.pinned === true);
const other18 = await post(william), one18 = await load('app/api/social/posts/[rid]/route.ts');
const asHim = async (method, id) => (await call(one18[method], engineer, { method, body: method === 'PUT' ? { title: 'x', body: 'x', format: 'text' } : undefined, params: { rid: String(id) } })).status;
const dropped18 = await post(fan), stays18 = await post(fan);
await drafts(william, { collection: [dropped18, stays18] }); await run("UPDATE records SET state='archived' WHERE id=?", dropped18);
answer = await drafts(william, { headline: 'Saved', collection: [dropped18, stays18] });
check('18: a pick that was deleted drops out instead of blocking a save', answer.status === 200 && answer.json.draft.collection.join() === String(stays18), answer);
check('18: no other post of his opens to Kym', await asHim('PUT', other18) >= 400 && await asHim('DELETE', other18) >= 400 && await asHim('PUT', wid) >= 400);
const hers = await logged(engineer), theirs18 = await logged(william);
check('18: the log names Kym for each change made for him', ['managed_profile.save', 'managed_profile.publish', 'managed_welcome.pin', 'managed_welcome.unpin'].every(action => hers.includes(action)) && !theirs18.some(action => action.startsWith('managed_')), hers);
for (const [name, who, code] of [['signed out', null, 401], ['another owner', otherOwner, 403], ['he, here', william, 403]]) check(`18: ${name}: can't delete the welcome post this way`, (await call(managedPost.DELETE, who, { method: 'DELETE' })).status === code);
answer = await call(managedPost.DELETE, engineer, { method: 'DELETE' });
check('18: Kym deletes the welcome post, and the log names Kym', answer.status === 200 && answer.json.post === null && !(await rows('SELECT 1 AS ok FROM records WHERE id=?', wid)).length && (await logged(engineer)).includes('managed_welcome.delete') && !(await logged(william)).includes('owner.delete'), answer);
check('18: a new one can be posted after that', (await mWelcome(engineer, words)).json.post?.id !== wid);
await uploadAs(fan, 'image/jpeg');
await run('UPDATE social_files SET created=1 WHERE id=?', face18); await uploadAs(fan, 'image/jpeg');
check('18: cleanup keeps the pictures Kym added for him', await kept(face18) && await kept(sign18));
check('18: Kym takes his profile down, and only his', (await mPublish(engineer, (await mGet(engineer)).json.version, false)).status === 200 && (await show(william, null)).json.executive === null && await settingsOf(engineer) === own18);

console.log(`\n${engine}: ${total - failures} of ${total} passed`);
if (engine === 'sqlite') cleanUp();
process.exit(failures ? 1 : 0);
