/* Who may open a Graphics Studio file, the live's stream or a members' replay, and who a camera is told to disconnect.
   Runs against a built app (`npm run build`), a disposable database and a stand-in file store on this computer.
   SQLite by default; set SIR_TEST_DATABASE_URL to an empty local PostgreSQL database to run it there. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { promises as fsp } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import postgres from 'postgres';
import { createTestAccount } from './lib/test-account.mjs';

const databaseUrl = process.env.SIR_TEST_DATABASE_URL || '';
if (process.env.DATABASE_URL || process.env.POSTGRES_URL) throw new Error('Refusing to run with a configured database. Use SIR_TEST_DATABASE_URL.');
if (databaseUrl && !(['127.0.0.1', 'localhost'].includes(new URL(databaseUrl).hostname) && new URL(databaseUrl).pathname.endsWith('_test'))) throw new Error('SIR_TEST_DATABASE_URL must be a local database whose name ends in _test.');

const port = Number(process.env.SIR_TEST_PORT || 3145);
const baseUrl = `http://127.0.0.1:${port}`;
const runId = `${Date.now()}`;
const dbPath = path.join(os.tmpdir(), `sir-studio-access-${process.pid}-${runId}.sqlite3`);
const password = 'Studio-access-local-password1';
const sql = databaseUrl ? postgres(databaseUrl, { max: 1, onnotice() {} }) : null;
const bool = value => sql ? value : Number(value);
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
let server;

async function db(statement, params = []) {
  if (sql) { let index = 0; return sql.unsafe(statement.replace(/\?/g, () => `$${++index}`), params); }
  const database = new DatabaseSync(dbPath);
  try { database.exec('PRAGMA busy_timeout=8000'); return database.prepare(statement).all(...params); } finally { database.close(); }
}

/* Stands in for the file store, which only signs links (`down` makes it fail), and for the video provider. */
const store = { signed: [], down: false };
const providerSecret = 'permanent-playback-id', providerAsks = [];
const playlists = {
  [`/${providerSecret}.m3u8`]: '#EXTM3U\n#EXT-X-INDEPENDENT-SEGMENTS\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="a",URI="/signed/audio.m3u8?signature=one"\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,AUDIO="a"\n/signed/high.m3u8?signature=two\n#EXT-X-STREAM-INF:BANDWIDTH=500000,AUDIO="a"\n/signed/low.m3u8?signature=three\n',
  '/signed/high.m3u8': '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:4,\nhttps://pieces.example.test/1.m4s?signature=x\n#EXTINF:4,\n2.m4s\n#EXT-X-RENDITION-REPORT:URI="low.m3u8?signature=three",LAST-MSN=2\n',
  '/backup.m3u8': '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nb1.ts\n',
};
const storeServer = http.createServer((request, response) => {
  if (request.method === 'GET') {
    providerAsks.push(request.url);
    const playlist = playlists[request.url.split('?')[0]];
    response.writeHead(playlist ? 200 : 404).end(playlist ?? '');
    return;
  }
  let raw = '';
  request.on('data', chunk => { raw += chunk; });
  request.on('end', () => {
    if (store.down) { response.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { code: 'bad_request', message: 'down' } })); return; }
    const scope = JSON.parse(raw);
    store.signed.push(scope);
    const payload = Buffer.from(JSON.stringify({ storeId: 'teststore', ownerId: 'test', ...scope })).toString('base64url');
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ delegationToken: `${payload}.test`, clientSigningToken: 'test-signing-key', validUntil: scope.validUntil }));
  });
});

async function request(route, { method = 'GET', cookie = '', body, headers = {} } = {}) {
  const response = await fetch(`${baseUrl}${route}`, { method, redirect: 'manual', headers: { ...headers, ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const raw = await response.text();
  let json = null;
  try { json = raw ? JSON.parse(raw) : null; } catch { /* A redirect has no body. */ }
  return { status: response.status, headers: response.headers, json, raw };
}

async function ok(route, options, label = route) {
  const result = await request(route, options);
  assert.ok(result.status < 300, `${label}: ${result.status} ${result.raw.slice(0, 200)}`);
  return result.json;
}

async function startServer() {
  const nextBin = path.join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next');
  server = spawn(process.execPath, [nextBin, 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    // Empty values win over anything a .env file sets, so only the disposable database and store are ever used.
    env: {
      ...process.env, NODE_ENV: 'test', SKIP_TEST_EMAILS: '1', DEV_AUTH_BYPASS: '0', SIR_LOCAL_AUTH_BYPASS: '0', SIR_DB: dbPath, VERCEL: '', VERCEL_ENV: '',
      DATABASE_URL: databaseUrl, DATABASE_URL_DATABASE_URL: '', DATABASE_URL_POSTGRES_URL: '', POSTGRES_URL: '',
      BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_teststore_local', BLOB_STORE_ID: '', VERCEL_BLOB_API_URL: `http://127.0.0.1:${storeServer.address().port}`,
    },
    stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true,
  });
  server.stderr.on('data', chunk => { if (!/\[graphics\] file link failed/.test(String(chunk))) process.stderr.write(String(chunk)); });
  for (let attempt = 0; attempt < 160; attempt += 1) {
    if (await fetch(`${baseUrl}/api/health`).then(response => response.status === 200, () => false)) return;
    await delay(250);
  }
  throw new Error('The test server did not start.');
}

async function member(label) {
  const email = `${label}-${runId}@example.test`;
  const user = await createTestAccount({ baseUrl, dbPath, databaseUrl, email, handle: `${label}_${runId}`.slice(0, 30), name: `Studio ${label}`, password });
  const login = await request('/api/login', { method: 'POST', body: { identifier: email, password } });
  assert.equal(login.status, 200, `login ${label}`);
  return { id: Number(user.id), email, cookie: login.headers.getSetCookie().map(value => value.split(';', 1)[0]).find(value => value.startsWith('sir_session=')) };
}

async function setLevel(person, societyId, rank, endsAt = null) {
  await db(`INSERT INTO society_memberships(user_id,society_id,tier,tier_rank,status,rss_token,updated) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET tier=excluded.tier,tier_rank=excluded.tier_rank,status=excluded.status`,
    [person.id, societyId, ['visitor', 'socialite', 'premier', 'founder'][rank], rank, rank ? 'active' : 'inactive', crypto.randomUUID(), Math.floor(Date.now() / 1000)]);
  await db('UPDATE society_memberships SET cancel_at_period_end=?,current_period_end=? WHERE user_id=?', [endsAt ? 1 : 0, endsAt, person.id]);
}

const fileUrl = name => `/api/live/graphics/${name}`;
const newFile = (slot, extension) => `${slot}-${crypto.randomUUID()}.${extension}`;

function assertPrivate(result, label) {
  assert.equal(result.headers.get('cache-control'), 'private, no-store', `${label}: never shared or kept`);
  assert.equal(result.headers.get('cdn-cache-control') ?? result.headers.get('vercel-cdn-cache-control'), null, `${label}: no CDN rule`);
}

const linkEnds = link => JSON.parse(Buffer.from(link.search.match(/[=]([A-Za-z0-9_-]+)\.test/)[1], 'base64url').toString()).validUntil - Date.now();

async function assertOpens(name, cookie, label) {
  const result = await request(fileUrl(name), { cookie });
  assert.equal(result.status, 302, `${label}: opens`);
  assertPrivate(result, label);
  const link = new URL(result.headers.get('location'));
  assert.equal(link.pathname, `/graphics/${name}`, `${label}: this file only`);
  const left = linkEnds(link);
  assert.ok(left > 0 && left <= (/\.(mp4|webm)$/.test(name) ? 10 : 1) * 60_000, `${label}: short-lived link, ${left} ms left`);
}

async function assertRefused(name, cookie, status, label, headers) {
  const result = await request(fileUrl(name), { cookie, headers });
  assert.equal(result.status, status, `${label}: refused with ${status}`);
  assertPrivate(result, label);
  assert.equal(result.headers.get('location'), null, `${label}: no link`);
  assert.equal(/blob\.vercel-storage|delegation/i.test(result.raw), false, `${label}: no link in the answer`);
  if (status === 403) assert.equal(result.json.code, 'SOCIETY_REQUIRED', `${label}: reason`);
}

try {
  await new Promise(resolve => storeServer.listen(0, '127.0.0.1', resolve));
  await startServer();
  const people = {};
  for (const label of ['owner', 'producer', 'nonmember', 'socialite', 'premier', 'founder', 'guest']) people[label] = await member(label);
  await db('UPDATE users SET role=?,admin=? WHERE id=?', ['owner', bool(true), people.owner.id]);
  await db('UPDATE users SET role=? WHERE id=?', ['producer', people.producer.id]);
  const asOwner = { cookie: people.owner.cookie };
  await ok('/api/society/live', asOwner);
  await ok('/api/live/production');
  const societyId = Number((await db('SELECT id FROM creator_societies LIMIT 1'))[0].id);
  for (const [label, rank] of [['nonmember', 0], ['socialite', 1], ['premier', 2], ['founder', 3], ['guest', 0]]) await setLevel(people[label], societyId, rank);
  const setGate = rank => ok('/api/society/live', { ...asOwner, method: 'PUT', body: { minTierRank: rank } }, `gate ${rank}`);
  const setLive = on => db('UPDATE live_stream_state SET is_live=?,current_state=?,active_source=?,publish_mode=?,playback_url=?,primary_playback_url=? WHERE id=?', [bool(on), on ? 'live' : 'offline', on ? 'primary' : 'offline', on ? 'external_hls' : 'none', on ? 'https://example.test/live.m3u8' : null, on ? 'https://example.test/live.m3u8' : null, 'current_event']);
  await setLive(true);
  const sessionId = `studio-${runId}`, now = Date.now();
  await db('INSERT INTO live_sessions(id,host_user_id,title,status,media_architecture,started_at,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)', [sessionId, people.owner.id, 'Studio access test', 'live', 'direct_p2p', now, 0, now, now]);

  // One file in every place a viewer's screen can take one from, and one saved but never shown.
  const files = {
    picture: newFile('logo', 'png'), video: newFile('roll-in-video', 'mp4'), logo: newFile('logo', 'webp'), rotationA: newFile('custom-graphic', 'jpg'), rotationB: newFile('custom-graphic', 'png'),
    cohost: newFile('custom-graphic', 'png'), talking: newFile('roll-in-video', 'webm'), voice: `cohost-voice-${crypto.randomUUID()}.mp3`,
  };
  const draft = newFile('roll-in-video', 'mp4');
  const save = async (text, extra) => {
    await ok('/api/owner/graphics/presets', { ...asOwner, method: 'POST', body: { type: 'LOWER_THIRD', contentPrimary: text, ...extra } }, `save ${text}`);
    return String((await db('SELECT id FROM owner_graphics_presets WHERE content_primary=?', [text]))[0].id);
  };
  const show = (id, on) => ok('/api/owner/graphics/presets', { ...asOwner, method: 'PATCH', body: { id, isActiveOnStream: on } }, 'on air');
  const motion = body => ok('/api/owner/graphics/motion', { ...asOwner, method: 'POST', body }, String(body.action));
  const shown = await save('Shown', { imageUrl: fileUrl(files.picture), mediaUrl: fileUrl(files.video) });
  // Words on screen that name another file do not open it.
  const words = await save(fileUrl(draft).slice(0, 180), {});
  await save('Never shown', { mediaUrl: fileUrl(draft) });
  await show(shown, true); await show(words, true);
  await ok('/api/owner/graphics/theme', { ...asOwner, method: 'PATCH', body: { customLogoUrl: fileUrl(files.logo), custom_logo_url: fileUrl(files.logo) } }, 'logo');
  await motion({ action: 'loop.start', presetIds: [await save('Rotation A', { imageUrl: fileUrl(files.rotationA) }), await save('Rotation B', { imageUrl: fileUrl(files.rotationB) })], intervalSeconds: 30 });
  await motion({ action: 'cohost.save', visible: true, name: 'Test co-host', mediaUrl: fileUrl(files.cohost), speakingUrl: fileUrl(files.talking), layout: 'corner' });
  await db('INSERT INTO broadcast_motion(slot,state,updated_at) VALUES(?,?,?)', ['caption', JSON.stringify({ id: 'line', text: 'Hello', startsAt: Date.now(), audioUrl: fileUrl(files.voice), durationMs: 20 * 60_000 }), Date.now()]);

  // What viewers are sent and what they may open are the same list.
  await setGate(0);
  const production = JSON.stringify((await request('/api/live/production')).json);
  for (const [place, name] of Object.entries(files)) assert.ok(production.includes(name), `${place} is on air`);

  const everyone = [['signed out', '', 0], ['non-member', people.nonmember.cookie, 0], ['Socialite', people.socialite.cookie, 1], ['Premier', people.premier.cookie, 2], ['Founding', people.founder.cookie, 3]];
  for (const gate of [0, 1, 2, 3]) {
    await setGate(gate);
    for (const [label, cookie, rank] of everyone) {
      const at = `level ${gate}, ${label}`, open = rank >= gate;
      await Promise.all(Object.entries(files).map(([place, name]) => open ? assertOpens(name, cookie, `${at}, ${place}`) : assertRefused(name, cookie, 403, `${at}, ${place}`)));
      await assertRefused(draft, cookie, open ? 404 : 403, `${at}, file never shown`);
      if (!open) await assertRefused(files.picture, cookie, 403, `${at}, pretending a level`, { 'x-society-view-as': 'founder' });
    }
    for (const label of ['owner', 'producer']) for (const name of [...Object.values(files), draft]) await assertOpens(name, people[label].cookie, `level ${gate}, ${label}`);
  }
  assert.ok(store.signed.length <= 9, `links are reused: ${store.signed.length} signed for 9 files`);
  assert.ok(store.signed.every(scope => scope.pathname.startsWith('graphics/') && scope.operations.join() === 'get'), 'links only read studio files');

  // Losing access mid-show, and having it while on stage.
  await setGate(2);
  await assertOpens(files.video, people.premier.cookie, 'member before losing the level');
  await setLevel(people.premier, societyId, 0);
  await assertRefused(files.video, people.premier.cookie, 403, 'member after losing the level');
  await setLevel(people.premier, societyId, 2, Math.floor(Date.now() / 1000) - 10);
  await assertRefused(files.video, people.premier.cookie, 403, 'expired member');
  await setLevel(people.premier, societyId, 2);
  await assertOpens(files.video, people.premier.cookie, 'member again');

  // A stage guest's camera: the server names who to disconnect, and only them.
  const invite = await ok('/api/owner/live/guests', { ...asOwner, method: 'POST', body: { ttlSeconds: 600 } }, 'invite');
  const join = cookie => request('/api/live/guest', { method: 'POST', cookie, body: { action: 'request', token: invite.token } });
  const { json: { participant } } = await join(people.guest.cookie);
  assert.equal((await join(people.socialite.cookie)).status, 409, 'an invite still works for one account only');
  await assertRefused(files.picture, people.guest.cookie, 403, 'guest not let in yet');
  await ok(`/api/owner/live/guests/${participant.id}`, { ...asOwner, method: 'PATCH', body: { action: 'admit' } }, 'admit');
  await assertOpens(files.picture, people.guest.cookie, 'guest on stage');
  const signals = (targetId, cookie, extra = '') => request(`/api/live/signaling?channel=${encodeURIComponent(participant.mediaChannel)}&targetId=${targetId}&after=0${extra}`, { cookie });
  const watch = async () => { for (const [id, person] of [['viewer-kept', people.founder], ['viewer-lost', people.premier], ['viewer-owner', people.owner]]) assert.equal((await signals(id, person.cookie)).status, 200, `${id} watches the guest`); };
  const guestPoll = async () => { const result = await signals('guest-publisher-test', people.guest.cookie, `&sessionId=${sessionId}`); assert.equal(result.status, 200, 'guest camera check'); return result.json.revokedViewerIds; };
  await watch();
  assert.deepEqual((await guestPoll()).filter(id => id.startsWith('viewer-')), [], 'nobody is disconnected while everyone may watch');
  await setLevel(people.premier, societyId, 0);
  await delay(4_200);
  await signals('viewer-kept', people.founder.cookie); await signals('viewer-owner', people.owner.cookie);
  assert.deepEqual((await guestPoll()).filter(id => id.startsWith('viewer-')), ['viewer-lost'], 'only the viewer who lost the level is disconnected');
  assert.equal((await signals('viewer-lost', people.premier.cookie)).status, 403, 'they cannot reconnect');
  assert.deepEqual((await signals('viewer-kept', people.founder.cookie)).json.revokedViewerIds, [], 'viewers are never told who was disconnected');
  // Nobody saw the answers above: the camera is still told, from the list of who may stay.
  const openTo = async () => {
    await delay(4_200);
    await signals('viewer-kept', people.founder.cookie); await signals('viewer-owner', people.owner.cookie); await signals('viewer-lost', people.premier.cookie);
    return (await signals('guest-publisher-test', people.guest.cookie, `&sessionId=${sessionId}`)).json.openViewerIds?.filter(id => id.startsWith('viewer-')).sort();
  };
  assert.deepEqual(await openTo(), ['viewer-kept', 'viewer-owner'], 'a lost notice does not keep a viewer connected');
  assert.equal((await signals('viewer-kept', people.founder.cookie)).json.openViewerIds, undefined, 'viewers never see the list');
  await setLevel(people.premier, societyId, 2);
  assert.deepEqual(await openTo(), ['viewer-kept', 'viewer-lost', 'viewer-owner'], 'a viewer who has the level again may stay');
  await ok(`/api/owner/live/guests/${participant.id}`, { ...asOwner, method: 'PATCH', body: { action: 'remove' } }, 'remove');
  await assertRefused(files.picture, people.guest.cookie, 403, 'guest taken off stage');

  // Everyone at once, as a camera asks, gives the answer each gets alone, for every kind of account at every level.
  const kinds = { 'signed out': '' };
  for (const [label, person] of Object.entries(people)) kinds[label] = person.cookie;
  const make = async (label, status, rank, endsAt = null) => {
    const person = await member(label);
    if (status) { await setLevel(person, societyId, rank, endsAt); await db('UPDATE society_memberships SET status=? WHERE user_id=?', [status, person.id]); }
    kinds[label] = person.cookie;
    return person;
  };
  const soon = Math.floor(Date.now() / 1000);
  await make('ended', 'active', 3, soon - 60); await make('ending', 'active', 3, soon + 3600); await make('late', 'past_due', 2); await make('trial', 'trialing', 2);
  await make('canceled', 'canceled', 3); await make('free', 'free', 0); await make('nothing');
  await db('UPDATE users SET role=? WHERE id=?', ['admin', (await make('staff')).id]);
  const second = await ok('/api/owner/live/guests', { ...asOwner, method: 'POST', body: { ttlSeconds: 600 } }, 'second invite');
  const onStage = await make('on_stage');
  const { json: { participant: stage } } = await request('/api/live/guest', { method: 'POST', cookie: onStage.cookie, body: { action: 'request', token: second.token } });
  await ok(`/api/owner/live/guests/${stage.id}`, { ...asOwner, method: 'PATCH', body: { action: 'admit' } }, 'admit second');
  const look = (id, cookie, extra = '') => request(`/api/live/signaling?channel=${encodeURIComponent(stage.mediaChannel)}&targetId=${encodeURIComponent(id)}&after=0${extra}`, { cookie });
  const compared = [];
  // The producer has no level of their own: only the show they host lets them in.
  const host = person => db('UPDATE live_sessions SET host_user_id=? WHERE id=?', [person.id, sessionId]);
  for (const [gate, hosting] of [[1, false], [2, true], [3, false]]) {
    await host(hosting ? people.producer : people.owner);
    await setGate(0);
    const names = Object.keys(kinds).map(label => [`all-${gate}-${label.replace(' ', '-')}`, kinds[label]]);
    for (const [id, cookie] of names) assert.equal((await look(id, cookie)).status, 200, `${id} joins while it is for everyone`);
    await setGate(gate);
    const open = new Set((await look('stage-publisher', onStage.cookie, `&sessionId=${sessionId}`)).json.openViewerIds);
    for (const [id, cookie] of names) {
      const alone = (await look(id, cookie)).status === 200;
      assert.equal(open.has(id), alone, `${id}: together ${open.has(id)}, alone ${alone}`);
      compared.push(alone);
    }
    assert.equal(open.has(`all-${gate}-producer`), hosting, `level ${gate}: a producer ${hosting ? 'keeps' : 'does not get'} the picture`);
    await delay(4_100);
  }
  assert.ok(compared.filter(Boolean).length > 12 && compared.filter(answer => !answer).length > 12, 'both answers were compared');

  // The live's stream: the provider's own address, the same for every show, stays on the server.
  const provider = `http://127.0.0.1:${storeServer.address().port}`;
  const feed = (url, source = 'primary') => db(`UPDATE live_stream_state SET ${source}_playback_url=?,active_source=? WHERE id=?`, [url, source, 'current_event']);
  await feed(`${provider}/${providerSecret}.m3u8`);
  const names = text => [providerSecret, 'signature=one', 'signature=two', 'signature=three'].some(secret => text.includes(secret));
  const manifest = cookie => request('/api/stream/manifest', { cookie });
  await setGate(0);
  const { playbackUrl } = (await manifest('')).json;
  const playlist = file => playbackUrl.replace('index.m3u8', file);
  assert.match(playbackUrl, /^\/api\/stream\/hls\/[0-9a-f]{16}\/index\.m3u8$/, 'viewers get this site\'s own address');
  for (const gate of [0, 1, 2, 3]) {
    await setGate(gate);
    for (const [label, cookie, rank] of everyone) for (const file of ['index.m3u8', '1.m3u8']) {
      const result = await request(playlist(file), { cookie });
      assert.equal(result.status, rank >= gate ? 200 : 403, `level ${gate}, ${label}, ${file}`);
      assert.match(result.headers.get('cache-control'), /no-store/, `${file}: never shared or kept`);
      assert.equal(names(result.raw), false, `${label}, ${file}: no provider address`);
    }
    for (const route of ['/api/stream/manifest', '/api/live/spotlight', '/api/stream/status']) assert.equal(names((await request(route, { cookie: people.founder.cookie })).raw), false, `${route}: no provider address`);
  }
  assert.ok((await manifest(people.owner.cookie)).json.playbackUrl.includes(providerSecret), 'production accounts keep the direct address');
  assert.deepEqual((await request(playlist('index.m3u8'), { cookie: people.founder.cookie })).raw.match(/\d\.m3u8/g), ['0.m3u8', '1.m3u8', '2.m3u8'], 'every quality and sound track is there');
  const media = (await request(`${playlist('1.m3u8')}?_HLS_msn=3&_HLS_part=1&other=x`, { cookie: people.founder.cookie })).raw;
  assert.ok(media.includes('https://pieces.example.test/1.m4s?signature=x') && media.includes(`${provider}/signed/2.m4s`) && media.includes(`URI="${provider}/signed/init.mp4"`), 'video pieces come straight from the provider');
  assert.ok(providerAsks.includes('/signed/high.m3u8?signature=two&_HLS_msn=3&_HLS_part=1'), 'low-latency requests are passed on, and nothing else');
  await setLevel(people.founder, societyId, 0);
  assert.equal((await request(playlist('1.m3u8'), { cookie: people.founder.cookie })).status, 403, 'losing the level stops the stream at the next refresh');
  await setLevel(people.founder, societyId, 3);
  for (const file of ['9.m3u8', '-1.m3u8', '0', 'x.m3u8', encodeURIComponent('http://127.0.0.1/a.m3u8')]) assert.equal((await request(playlist(file), { cookie: people.founder.cookie })).status, 404, `no playlist ${file}`);
  await feed(`${provider}/backup.m3u8`, 'backup');
  assert.equal((await request(playbackUrl, { cookie: people.founder.cookie })).status, 404, 'the other feed has its own address');
  const backup = (await manifest(people.founder.cookie)).json.playbackUrl;
  assert.ok((await request(backup, { cookie: people.founder.cookie })).raw.includes(`${provider}/b1.ts`), 'a feed with one quality plays');
  await feed(`${provider}/missing.m3u8`);
  assert.equal((await request((await manifest(people.founder.cookie)).json.playbackUrl, { cookie: people.founder.cookie })).status, 502, 'provider down');
  await feed(`${provider}/${providerSecret}.m3u8`);

  // Replays: a members' one opens for its level, with a link that runs out soon; one for everyone keeps its long link.
  const replay = async (rank, published) => {
    const id = crypto.randomUUID(), at = Math.floor(Date.now() / 1000);
    await request(`/api/live/recordings/${id}`);
    await db('INSERT INTO live_recordings(id,pathname,mime,bytes,min_tier_rank,created) VALUES(?,?,?,?,?,?)', [id, `lives/${id}.mp4`, 'video/mp4', 10, rank, at]);
    if (published) await db('INSERT INTO live_catalog_videos(title,playback_url,is_active,status,created_at,updated_at) VALUES(?,?,?,?,?,?)', [`Replay ${id}`, `/api/live/recordings/${id}`, bool(true), 'published', at, at]);
    return cookie => request(`/api/live/recordings/${id}`, { cookie });
  };
  const minutes = result => Math.round(linkEnds(new URL(result.headers.get('location'))) / 60_000);
  const [members, open, hidden] = [await replay(2, true), await replay(0, true), await replay(0, false)];
  assert.equal(minutes(await members(people.premier.cookie)), 30, 'members replay link');
  for (const cookie of ['', people.socialite.cookie]) assert.equal((await members(cookie)).status, 403, 'members replay refused');
  await setLevel(people.premier, societyId, 0);
  assert.equal((await members(people.premier.cookie)).status, 403, 'members replay refused after losing the level');
  await setLevel(people.premier, societyId, 2);
  assert.equal(minutes(await open('')), 720, 'replay for everyone');
  assert.equal((await hidden(people.founder.cookie)).status, 404, 'unpublished replay');
  assert.equal(minutes(await hidden(people.owner.cookie)), 30, 'unpublished replay, owner');
  await setGate(2);

  // Off air: taken down one by one, then the whole show, even though the level goes back to everyone.
  await show(shown, false);
  for (const name of [files.picture, files.video]) { await assertRefused(name, people.founder.cookie, 404, 'taken off air'); await assertOpens(name, people.producer.cookie, 'studio preview'); }
  await assertOpens(files.logo, people.founder.cookie, 'still on air');
  await setLive(false); await setGate(0);
  assert.equal((await request(playbackUrl)).status, 404, 'show over, stream');
  for (const [label, cookie] of everyone) for (const name of Object.values(files)) await assertRefused(name, cookie, 404, `show over, ${label}`);
  for (const name of [...Object.values(files), draft]) await assertOpens(name, people.owner.cookie, 'show over, owner');

  // Names that are not studio files, and a store that fails.
  for (const name of ['nothing.png', '..%2Frecordings%2Fa.mp4', files.picture.toUpperCase(), `${files.picture}.exe`]) await assertRefused(name, people.owner.cookie, 404, `bad name ${name}`);
  store.down = true;
  await assertRefused(newFile('logo', 'png'), people.owner.cookie, 503, 'store down');
  store.down = false;

  // Uploading is still for production accounts only.
  const upload = cookie => request('/api/owner/graphics/assets', { method: 'POST', cookie, body: { type: 'blob.generate-client-token', payload: { pathname: `graphics/${newFile('logo', 'png')}`, multipart: false, clientPayload: null } } });
  assert.deepEqual((await Promise.all(['', people.founder.cookie, people.producer.cookie, people.owner.cookie].map(upload))).map(result => result.status), [401, 403, 200, 200], 'upload permission');

  console.log(JSON.stringify({ status: 'PASS', mode: sql ? 'postgres' : 'sqlite', checks: ['every_place_and_level', 'production_accounts', 'never_shown_files', 'mid_show_and_expired', 'stage_guest', 'guest_camera_revocation', 'lost_disconnect_notice', 'everyone_at_once_equals_one_by_one', 'hidden_stream_address', 'replay_links', 'single_use_invite', 'off_air', 'private_short_links', 'uploads'] }));
} finally {
  if (server) { if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); else server.kill(); await delay(300); }
  storeServer.close();
  await sql?.end({ timeout: 5 });
  await fsp.rm(dbPath, { force: true }).catch(() => {});
}
