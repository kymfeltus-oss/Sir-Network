import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { createTestAccount } from './lib/test-account.mjs';

if (process.env.DATABASE_URL || process.env.DATABASE_URL_DATABASE_URL || process.env.DATABASE_URL_POSTGRES_URL || process.env.POSTGRES_URL) {
  throw new Error('Live Society gate tests refuse a configured PostgreSQL URL. Use a disposable local database only.');
}

const managedServer = !process.env.SIR_TEST_BASE_URL;
const port = Number(process.env.SIR_TEST_PORT || 3140);
const baseUrl = String(process.env.SIR_TEST_BASE_URL || `http://127.0.0.1:${port}`).replace(/\/$/, '');
const parsedBase = new URL(baseUrl);
if (!['127.0.0.1', 'localhost', '[::1]'].includes(parsedBase.hostname)) throw new Error('Live Society gate tests only run against a local host.');

const temporaryDb = !process.env.SIR_DB;
const dbPath = process.env.SIR_DB || path.join(os.tmpdir(), `sir-live-society-gate-${process.pid}-${Date.now()}.sqlite3`);
const runId = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const password = 'Live-gate-local-test-password1';
let server;

function cookieFrom(response) {
  const values = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [response.headers.get('set-cookie') || ''];
  return values.map(value => value.split(';', 1)[0]).find(value => value.startsWith('sir_session=')) || '';
}

async function request(route, { method = 'GET', cookie = '', body, headers: extraHeaders = {} } = {}) {
  const headers = { ...extraHeaders };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  const response = await fetch(`${baseUrl}${route}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const raw = await response.text();
  let json = null;
  try { json = raw ? JSON.parse(raw) : null; } catch { /* status assertions do not need a body */ }
  return { response, json, cookie: cookieFrom(response) };
}

function assertStatus(result, status, label) {
  assert.equal(result.response.status, status, `${label}: expected ${status}, got ${result.response.status}`);
}

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function registerAndLogin(label) {
  const email = `${label}-${runId}@example.test`;
  const user = await createTestAccount({ baseUrl, dbPath, email, handle: `${label}_${runId}`.slice(0, 30), name: `Live gate ${label}`, password });
  const login = await request('/api/login', { method: 'POST', body: { identifier: email, password } });
  assertStatus(login, 200, `login ${label}`);
  assert.ok(login.cookie, `login ${label}: session cookie missing`);
  return { cookie: login.cookie, user };
}

function withDb(callback) {
  const database = new DatabaseSync(dbPath);
  try { return callback(database); } finally { database.close(); }
}

function seedLiveState() {
  const playbackUrl = 'https://example.test/sir-live-test.m3u8';
  withDb(database => {
    database.prepare(`
      INSERT INTO live_stream_state
        (id,is_live,current_state,active_source,playback_url,primary_playback_url,publish_mode,publish_status,playback_status,updated_at)
      VALUES ('current_event',1,'live','primary',?,?,?,'publishing','live',CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET
        is_live=1,current_state='live',active_source='primary',playback_url=excluded.playback_url,
        primary_playback_url=excluded.primary_playback_url,publish_mode=excluded.publish_mode,
        publish_status='publishing',playback_status='live',updated_at=CURRENT_TIMESTAMP
    `).run(playbackUrl, playbackUrl, 'external_hls');
  });
}

function setMembership(userId, societyId, rank, status = rank > 0 ? 'active' : 'inactive', { cancelAtPeriodEnd = 0, currentPeriodEnd = null } = {}) {
  const tier = rank >= 3 ? 'founder' : rank >= 2 ? 'premier' : rank >= 1 ? 'socialite' : 'visitor';
  withDb(database => {
    database.prepare(`
      INSERT INTO society_memberships(user_id,society_id,tier,tier_rank,status,rss_token,updated)
      VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET society_id=excluded.society_id,tier=excluded.tier,
        tier_rank=excluded.tier_rank,status=excluded.status,updated=excluded.updated
    `).run(userId, societyId, tier, rank, status, `test-${crypto.randomUUID()}`, Math.floor(Date.now() / 1000));
    database.prepare('UPDATE society_memberships SET cancel_at_period_end=?,current_period_end=? WHERE user_id=?').run(cancelAtPeriodEnd, currentPeriodEnd, userId);
  });
}

function seedLiveSession(hostUserId, sessionId) {
  const now = Date.now();
  withDb(database => {
    database.prepare(`
      INSERT INTO live_sessions(id,host_user_id,title,status,media_architecture,started_at,revision,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET status='live',host_user_id=excluded.host_user_id,updated_at=excluded.updated_at
    `).run(sessionId, hostUserId, 'Gate test session', 'live', 'direct_p2p', now, 0, now, now);
    database.prepare(`
      INSERT INTO live_session_participants(id,session_id,user_id,role,status,display_name,media_channel,connected_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?)
      ON CONFLICT(session_id,user_id,role) DO UPDATE SET status='connected',updated_at=excluded.updated_at
    `).run(`host-${sessionId}`, sessionId, hostUserId, 'host', 'connected', 'Gate host', `host-${sessionId}`, now, now);
  });
}

function setGuestStatus(userId, sessionId, status) {
  const now = Date.now();
  withDb(database => database.prepare('UPDATE live_session_participants SET status=?,updated_at=? WHERE session_id=? AND user_id=? AND role=?').run(status, now, sessionId, userId, 'guest'));
}

function seedPublisherState(userId, email) {
  const sessionId = `publisher-${runId}`;
  const channel = `sir-live-camera-${sessionId}`;
  withDb(database => database.prepare(`
    UPDATE live_stream_state SET is_live=1,current_state='live',active_source='offline',playback_url=NULL,
      primary_playback_url=NULL,publish_mode='browser_camera',publish_status='publishing',playback_status='ready',
      publisher_session_id=?,publisher_channel=?,publisher_session_expires_at=?,publisher_user_id=?,updated_by=?,updated_at=CURRENT_TIMESTAMP
    WHERE id='current_event'
  `).run(sessionId, channel, Date.now() + 60_000, userId, email));
  return { sessionId, channel };
}

function assertNoMediaSecrets(result, label) {
  for (const key of ['playback_url', 'playbackUrl', 'poster_url', 'posterUrl', 'sessionId', 'channel', 'iceServers', 'session', 'participants', 'guestMedia', 'liveEventId']) {
    assert.equal(Object.hasOwn(result.json || {}, key), false, `${label}: must not expose ${key}`);
  }
}

async function startLocalServer() {
  const nextBin = path.join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next');
  const win = process.platform === 'win32';
  const command = win ? `""${process.execPath}" "${nextBin}" start --hostname 127.0.0.1 --port ${port}"` : '';
  server = spawn(win ? (process.env.ComSpec || 'cmd.exe') : process.execPath, win ? ['/d', '/c', command] : [nextBin, 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: process.cwd(),
    // Empty database variables are intentional: Next loads .env.local, and an omitted variable would let that
    // configured deployment database win over the disposable SQLite path.
    env: { ...process.env, NODE_ENV: 'test', SKIP_TEST_EMAILS: '1', DEV_AUTH_BYPASS: '0', SIR_LOCAL_AUTH_BYPASS: '0', SIR_DB: dbPath, DATABASE_URL: '', DATABASE_URL_DATABASE_URL: '', DATABASE_URL_POSTGRES_URL: '', POSTGRES_URL: '', VERCEL: '', VERCEL_ENV: '' },
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
    windowsVerbatimArguments: win,
  });
  server.stderr.on('data', chunk => process.stderr.write(String(chunk)));
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const health = await fetch(`${baseUrl}/api/health`);
      if (health.status === 200 || health.status === 503) { await new Promise(resolve => setTimeout(resolve, 500)); return; }
    } catch { /* wait for Next */ }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('Local Live Society gate test server did not become reachable.');
}

async function stopLocalServer() {
  if (!server || server.killed) return;
  const pid = server.pid;
  // Windows: end the whole group first. Once its first process is gone, the server under it can no longer be found.
  if (process.platform === 'win32' && pid) spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'taskkill', '/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  server.kill();
  server.stderr?.destroy();
  await new Promise(resolve => setTimeout(resolve, 300));
}

/** Chat, on-screen graphics, reactions and gifts follow the same level as the video. Starts and ends at the Premier gate. */
async function checkRoomExtras({ owner, nonMember, socialite, premier, founder, sessionId, societyId }) {
  const setGate = async rank => assertStatus(await request('/api/society/live', { method: 'PUT', cookie: owner.cookie, body: { minTierRank: rank } }), 200, `gate ${rank}`);
  const everyone = [['signed-out', '', 0], ['non-member', nonMember.cookie, 0], ['Socialite', socialite.cookie, 1], ['Premier', premier.cookie, 2], ['Founding', founder.cookie, 3], ['Owner', owner.cookie, 99]];
  const giftId = (await request('/api/gifts/catalog')).json.gifts.sort((a, b) => a.coinCost - b.coinCost)[0].id;
  const balance = userId => withDb(database => Number(database.prepare('SELECT balance FROM coin_wallets WHERE user_id=?').get(userId).balance));
  const rows = table => withDb(database => Number(database.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n));
  for (const person of [nonMember, socialite, premier, founder]) withDb(database => database.prepare('INSERT INTO coin_wallets(user_id,balance,frozen,lifetime_purchased,lifetime_spent,updated) VALUES(?,?,0,0,0,?) ON CONFLICT(user_id) DO UPDATE SET balance=excluded.balance').run(person.user.id, 5000, Date.now()));

  const secret = `Members graphic ${runId}`;
  const graphic = await request('/api/owner/graphics/presets', { method: 'POST', cookie: owner.cookie, body: { type: 'LOWER_THIRD', contentPrimary: secret } });
  assert.ok(graphic.response.ok, `save graphic: ${graphic.response.status}`);
  const graphicId = withDb(database => database.prepare('SELECT id FROM owner_graphics_presets WHERE content_primary=?').get(secret).id);
  assertStatus(await request('/api/owner/graphics/presets', { method: 'PATCH', cookie: owner.cookie, body: { id: graphicId, isActiveOnStream: true } }), 200, 'graphic on air');
  const chatSecret = `Members chat ${runId}`;
  assertStatus(await request('/api/live/chat', { method: 'POST', cookie: owner.cookie, body: { body: chatSecret } }), 201, 'owner chat');
  assertStatus(await request('/api/live/gifts', { method: 'POST', cookie: founder.cookie, body: { giftId, quantity: 1, clientRequestId: crypto.randomUUID() } }), 201, 'Founding gift');

  for (const gate of [0, 1, 2, 3]) {
    await setGate(gate);
    for (const [label, cookie, rank] of everyone) {
      const at = `gate ${gate} ${label}`;
      const open = rank >= gate;
      for (const [route, holds] of [['/api/live/chat', body => JSON.stringify(body).includes(chatSecret)], ['/api/live/production', body => JSON.stringify(body).includes(secret)], ['/api/live/gifts', body => body.gifts.length > 0]]) {
        for (const headers of open ? [{}] : [{}, { 'x-society-view-as': 'founder' }]) {
          const result = await request(route, { cookie, headers });
          assertStatus(result, 200, `${at} ${route}`);
          assert.equal(result.json.locked === true, !open, `${at} ${route}: locked`);
          assert.equal(holds(result.json), open, `${at} ${route}: contents`);
        }
      }
      const before = [rows('sir_live_chat_messages'), rows('live_session_reactions'), rows('live_gift_events')];
      const user = { 'non-member': nonMember, Socialite: socialite, Premier: premier, Founding: founder }[label]?.user;
      const coins = user && balance(user.id);
      const sends = await Promise.all([
        request('/api/live/chat', { method: 'POST', cookie, body: { body: `${at} hello` } }),
        request('/api/live/reactions', { method: 'POST', cookie, body: { reaction: 'heart', count: 1, clientRequestId: crypto.randomUUID() } }),
        ...(label === 'Owner' ? [] : [request('/api/live/gifts', { method: 'POST', cookie, body: { giftId, quantity: 1, clientRequestId: crypto.randomUUID() } })]),
      ]);
      const expected = !cookie ? [401, 401, 401] : open ? [201, 200, 201] : [403, 403, 403];
      sends.forEach((result, index) => {
        assertStatus(result, expected[index], `${at} send ${index}`);
        if (expected[index] === 403) assert.equal(result.json.code, 'SOCIETY_REQUIRED', `${at} send ${index}: code`);
      });
      if (!cookie || !open) {
        assert.deepEqual([rows('sir_live_chat_messages'), rows('live_session_reactions'), rows('live_gift_events')], before, `${at}: nothing saved`);
        if (user) assert.equal(balance(user.id), coins, `${at}: no coins spent`);
      } else if (user) assert.ok(balance(user.id) < coins, `${at}: gift charged`);
    }
  }

  // The host keeps chatting whatever their level: a producer has no Society level of their own.
  await setGate(2);
  const setHost = (userId, role) => withDb(database => {
    database.prepare('UPDATE users SET role=? WHERE id=?').run(role, nonMember.user.id);
    database.prepare('UPDATE live_sessions SET host_user_id=? WHERE id=?').run(userId, sessionId);
  });
  setHost(nonMember.user.id, 'producer');
  assertStatus(await request('/api/live/chat', { method: 'POST', cookie: nonMember.cookie, body: { body: 'Host here' } }), 201, 'producer host chat');
  setHost(owner.user.id, 'user');
  assertStatus(await request('/api/live/chat', { method: 'POST', cookie: nonMember.cookie, body: { body: 'Not host' } }), 403, 'former host chat');
  // A membership that has run out closes all three at once.
  setMembership(premier.user.id, societyId, 2, 'active', { cancelAtPeriodEnd: 1, currentPeriodEnd: Math.floor(Date.now() / 1000) - 10 });
  assertStatus(await request('/api/live/chat', { method: 'POST', cookie: premier.cookie, body: { body: 'Expired' } }), 403, 'expired member chat');
  assertStatus(await request('/api/live/gifts', { method: 'POST', cookie: premier.cookie, body: { giftId, quantity: 1 } }), 403, 'expired member gift');
  assert.equal((await request('/api/live/production', { cookie: premier.cookie })).json.locked, true, 'expired member graphics');
  setMembership(premier.user.id, societyId, 2);
}

try {
  if (managedServer) await startLocalServer();

  const owner = await registerAndLogin('live_owner');
  const nonMember = await registerAndLogin('live_nonmember');
  const socialite = await registerAndLogin('live_socialite');
  const premier = await registerAndLogin('live_premier');
  const founder = await registerAndLogin('live_founder');
  const forwarded = await registerAndLogin('live_forwarded');
  const otherAdmin = await registerAndLogin('live_other_admin');
  withDb(database => database.prepare('UPDATE users SET role=?,admin=?,onboarding_completed=? WHERE id=?').run('owner', 1, 1, owner.user.id));
  withDb(database => database.prepare('UPDATE users SET role=?,admin=?,onboarding_completed=? WHERE id=?').run('admin', 1, 1, otherAdmin.user.id));

  // Initialize the Society and Live rows through the app, then seed only the disposable test database.
  assertStatus(await request('/api/society/live', { cookie: owner.cookie }), 200, 'initialize Society');
  seedLiveState();
  const society = withDb(database => database.prepare('SELECT id FROM creator_societies LIMIT 1').get());
  assert.ok(society?.id, 'Society row should exist');

  setMembership(socialite.user.id, Number(society.id), 1);
  setMembership(premier.user.id, Number(society.id), 2);
  setMembership(founder.user.id, Number(society.id), 3);
  setMembership(nonMember.user.id, Number(society.id), 0);
  setMembership(forwarded.user.id, Number(society.id), 0);

  assertStatus(await request('/api/society/live', { method: 'PUT', cookie: owner.cookie, body: { minTierRank: 0 } }), 200, 'public gate');
  for (const [label, cookie] of [['signed-out', ''], ['registered non-member', nonMember.cookie], ['Socialite', socialite.cookie], ['Premier', premier.cookie], ['Founding', founder.cookie], ['Owner', owner.cookie]]) {
    const result = await request('/api/stream/manifest', { cookie });
    assertStatus(result, 200, `gate 0 ${label}`);
  }

  assertStatus(await request('/api/society/live', { method: 'PUT', cookie: owner.cookie, body: { minTierRank: 2 } }), 200, 'Premier gate');
  const lockedRoutes = [
    ['/api/stream/manifest', 403],
    ['/api/stream/direct-camera', 403],
    ['/api/live/ice-servers', 403],
    ['/api/live/signaling?channel=gate-test&targetId=viewer&after=0', 403],
  ];
  for (const [label, cookie] of [['signed-out', ''], ['registered non-member', nonMember.cookie]]) {
    for (const [route, status] of lockedRoutes) {
      const result = await request(route, { cookie });
      assertStatus(result, status, `${label} ${route}`);
      assert.equal(result.json.code, 'SOCIETY_REQUIRED', `${label} ${route}: machine-readable Society code`);
      assertNoMediaSecrets(result, `${label} ${route}`);
    }
    const postSignal = await request('/api/live/signaling', {
      method: 'POST',
      cookie,
      body: { channel: 'gate-test', senderId: 'spoofed-owner', targetId: 'publisher', sessionId: 'spoofed-session', payload: { type: 'offer' } },
    });
    assertStatus(postSignal, 403, `${label} signaling POST`);
    assert.equal(postSignal.json.code, 'SOCIETY_REQUIRED', `${label} signaling POST: machine-readable Society code`);
  }
  for (const route of ['/api/live/feed', '/api/live/session', '/api/stream/status', '/api/live/spotlight']) {
    for (const [label, cookie] of [['signed-out', ''], ['registered non-member', nonMember.cookie]]) {
      const result = await request(route, { cookie });
      assertStatus(result, 200, `${label} locked ${route}`);
      assert.equal(result.json.locked, true, `${label} ${route}: should be locked`);
      assertNoMediaSecrets(result, `${label} ${route}`);
    }
  }

  const lockedPage = await fetch(`${baseUrl}/live/stream`, { cache: 'no-store' });
  assertStatus({ response: lockedPage }, 200, 'locked stream page');
  assert.match(await lockedPage.text(), /Premier Socialite/i, 'locked stream page wording');

  const ownerManifest = await request('/api/stream/manifest', { cookie: owner.cookie });
  assertStatus(ownerManifest, 200, 'owner bypass');
  assert.equal(ownerManifest.json.playbackUrl, 'https://example.test/sir-live-test.m3u8', 'owner can view locked live');

  assertStatus(await request('/api/stream/manifest', { cookie: nonMember.cookie, headers: { 'x-society-view-as': 'founder' } }), 403, 'non-creator view-as header cannot grant access');
  assertStatus(await request('/api/stream/manifest?viewAs=founder', { cookie: nonMember.cookie }), 403, 'non-creator view-as query cannot grant access');
  for (const [label, cookie, allowed] of [['registered non-member', nonMember.cookie, false], ['Socialite', socialite.cookie, false], ['Premier', premier.cookie, true], ['Founding', founder.cookie, true], ['Owner', owner.cookie, true]]) {
    const result = await request('/api/stream/manifest', { cookie });
    assertStatus(result, allowed ? 200 : 403, `gate 2 ${label}`);
  }

  // Gate changes use the same server-confirmed decision at ranks 1 and 3.
  assertStatus(await request('/api/society/live', { method: 'PUT', cookie: owner.cookie, body: { minTierRank: 1 } }), 200, 'Socialite gate');
  assertStatus(await request('/api/stream/manifest', { cookie: socialite.cookie }), 200, 'Socialite at gate 1');
  assertStatus(await request('/api/stream/manifest', { cookie: nonMember.cookie }), 403, 'non-member at gate 1');
  assertStatus(await request('/api/society/live', { method: 'PUT', cookie: owner.cookie, body: { minTierRank: 3 } }), 200, 'Founding gate');
  assertStatus(await request('/api/stream/manifest', { cookie: premier.cookie }), 403, 'Premier below gate 3');
  assertStatus(await request('/api/stream/manifest', { cookie: founder.cookie }), 200, 'Founding at gate 3');
  assertStatus(await request('/api/society/live', { method: 'PUT', cookie: owner.cookie, body: { minTierRank: 2 } }), 200, 'restore Premier gate');

  // A canceled/expired membership is denied even if its old tier rank remains in the row.
  setMembership(premier.user.id, Number(society.id), 2, 'active', { cancelAtPeriodEnd: 1, currentPeriodEnd: Math.floor(Date.now() / 1000) - 10 });
  assertStatus(await request('/api/stream/manifest', { cookie: premier.cookie }), 403, 'expired canceled Premier membership');
  setMembership(premier.user.id, Number(society.id), 2);
  assertStatus(await request('/api/stream/manifest', { cookie: premier.cookie }), 200, 'restored Premier membership');
  setMembership(founder.user.id, Number(society.id), 3, 'inactive');
  assertStatus(await request('/api/stream/manifest', { cookie: founder.cookie }), 403, 'inactive Founding membership');
  setMembership(founder.user.id, Number(society.id), 3);

  // The gate is evaluated on every request: revoking the membership immediately removes playback access.
  const revokedFeed = await request('/api/live/feed', { cookie: nonMember.cookie });
  assertStatus(revokedFeed, 200, 'revoked feed lock');
  assert.equal(revokedFeed.json.locked, true, 'unentitled viewer receives a locked feed');
  assertNoMediaSecrets(revokedFeed, 'revoked feed');
  const lockedStatus = await request('/api/stream/status', { cookie: nonMember.cookie });
  assertStatus(lockedStatus, 200, 'mid-stream locked status');
  assert.equal(lockedStatus.json.locked, true, 'mid-stream revoke reports locked state');
  assertStatus(await request('/api/society/live', { method: 'PUT', cookie: owner.cookie, body: { minTierRank: 0 } }), 200, 'lower gate to public');
  const restoredStatus = await request('/api/stream/status', { cookie: nonMember.cookie });
  assertStatus(restoredStatus, 200, 'restored public status');
  assert.equal(restoredStatus.json.locked, undefined, 'lowering the gate clears the locked state without reload');
  assertStatus(await request('/api/stream/manifest', { cookie: nonMember.cookie }), 200, 'lowered gate restores playback');
  assertStatus(await request('/api/society/live', { method: 'PUT', cookie: owner.cookie, body: { minTierRank: 2 } }), 200, 'restore locked gate');

  // Invite preview/request is allowed without media; only the current session's admitted guest record bypasses the gate.
  const guestSessionId = `gate-test-${runId}`;
  seedLiveSession(owner.user.id, guestSessionId);
  await checkRoomExtras({ owner, nonMember, socialite, premier, founder, sessionId: guestSessionId, societyId: Number(society.id) });
  const invite = await request('/api/owner/live/guests', { method: 'POST', cookie: owner.cookie, body: { ttlSeconds: 600 } });
  assertStatus(invite, 201, 'owner creates guest invite');
  assert.ok(invite.json?.token, 'guest invite token');
  assertStatus(await request(`/api/live/guest?token=${encodeURIComponent(invite.json.token)}`), 200, 'anonymous invite preview');
  const guestRequest = await request('/api/live/guest', { method: 'POST', cookie: nonMember.cookie, body: { action: 'request', token: invite.json.token } });
  assertStatus(guestRequest, 201, 'unentitled guest requests admission');
  const guestParticipant = guestRequest.json.participant;
  assert.ok(guestParticipant?.mediaChannel, 'guest participant receives a private media channel only as metadata for the invite flow');
  assertStatus(await request('/api/stream/manifest', { cookie: nonMember.cookie }), 403, 'unadmitted guest cannot watch');
  assertStatus(await request(`/api/live/guest?token=${encodeURIComponent(invite.json.token)}`, { cookie: forwarded.cookie }), 200, 'forwarded invite preview');
  assertStatus(await request('/api/live/guest', { method: 'POST', cookie: forwarded.cookie, body: { action: 'request', token: invite.json.token } }), 409, 'forwarded invite cannot be used by a second account');
  assertStatus(await request('/api/live/guest', { method: 'POST', cookie: nonMember.cookie, body: { action: 'request', token: invite.json.token } }), 201, 'the invited guest can come back with their own link');
  withDb(database => assert.equal(database.prepare("SELECT COUNT(*) AS n FROM live_session_participants WHERE session_id=? AND role='guest'").get(guestSessionId).n, 1, 'one invite makes one guest entry'));
  assertStatus(await request('/api/stream/manifest', { cookie: forwarded.cookie }), 403, 'forwarded invite holder cannot watch');
  setGuestStatus(nonMember.user.id, guestSessionId, 'admitted');
  assertStatus(await request('/api/stream/manifest', { cookie: nonMember.cookie }), 200, 'admitted guest can watch host');
  const guestSignal = await request('/api/live/signaling', { method: 'POST', cookie: nonMember.cookie, body: { channel: guestParticipant.mediaChannel, senderId: 'guest-client', targetId: 'publisher', payload: { type: 'ice', candidate: {} } } });
  assertStatus(guestSignal, 200, 'admitted guest can publish on own channel');
  assertStatus(await request(`/api/live/signaling?channel=${encodeURIComponent(guestParticipant.mediaChannel)}&targetId=publisher&after=0`, { cookie: forwarded.cookie }), 403, 'unadmitted forwarded viewer cannot receive guest camera');
  assertStatus(await request('/api/live/chat', { method: 'POST', cookie: nonMember.cookie, body: { body: 'Hello from the stage' } }), 201, 'admitted guest can chat');
  assertStatus(await request(`/api/owner/live/guests/${guestParticipant.id}`, { method: 'PATCH', cookie: owner.cookie, body: { action: 'remove' } }), 200, 'host removes the guest');
  for (const [label, cookie] of [['removed guest', nonMember.cookie], ['forwarded viewer', forwarded.cookie]]) {
    assertStatus(await request('/api/live/guest', { method: 'POST', cookie, body: { action: 'request', token: invite.json.token } }), 404, `${label} cannot use the link after the removal`);
  }
  const race = await request('/api/owner/live/guests', { method: 'POST', cookie: owner.cookie, body: { ttlSeconds: 600 } });
  const racers = await Promise.all([socialite, forwarded].map(person => request('/api/live/guest', { method: 'POST', cookie: person.cookie, body: { action: 'request', token: race.json.token } })));
  assert.deepEqual(racers.map(result => result.response.status).sort(), [201, 409], 'two accounts at once: only one gets the invite');
  assertStatus(await request('/api/live/chat', { method: 'POST', cookie: nonMember.cookie, body: { body: 'Still here?' } }), 403, 'removed guest cannot chat');
  assertStatus(await request('/api/stream/manifest', { cookie: nonMember.cookie }), 403, 'removed guest loses host access');
  withDb(database => database.prepare('UPDATE live_sessions SET status=?,updated_at=? WHERE id=?').run('ended', Date.now(), guestSessionId));

  // The authenticated owner can still use the publisher channel at gate 2; a fake session/channel cannot.
  const publisher = seedPublisherState(owner.user.id, owner.user.email);
  const publisherSignal = { channel: publisher.channel, senderId: 'owner-publisher', targetId: 'viewer', sessionId: publisher.sessionId, payload: { type: 'offer', sdp: {} } };
  assertStatus(await request('/api/live/signaling', { method: 'POST', cookie: owner.cookie, body: publisherSignal }), 200, 'owner publisher signaling');
  assertStatus(await request(`/api/live/signaling?channel=${encodeURIComponent(publisher.channel)}&targetId=viewer&sessionId=${encodeURIComponent(publisher.sessionId)}&after=0`, { cookie: owner.cookie }), 200, 'owner publisher signaling poll');
  assertStatus(await request('/api/live/signaling', { method: 'POST', cookie: owner.cookie, body: { ...publisherSignal, channel: 'fake-channel', sessionId: 'fake-session' } }), 403, 'spoofed owner session cannot authorize another channel');
  const keptViewer = await request(`/api/live/signaling?channel=${encodeURIComponent(publisher.channel)}&targetId=kept-viewer&after=0`, { cookie: founder.cookie });
  assertStatus(keptViewer, 200, 'entitled viewer registers with publisher channel');
  const revokedViewer = await request(`/api/live/signaling?channel=${encodeURIComponent(publisher.channel)}&targetId=revoked-viewer&after=0`, { cookie: premier.cookie });
  assertStatus(revokedViewer, 200, 'viewer registers before entitlement revoke');
  setMembership(premier.user.id, Number(society.id), 0);
  await delay(4_100);
  const afterRevoke = await request(`/api/live/signaling?channel=${encodeURIComponent(publisher.channel)}&targetId=publisher&sessionId=${encodeURIComponent(publisher.sessionId)}&after=0`, { cookie: owner.cookie });
  assertStatus(afterRevoke, 200, 'publisher reconciles revoked viewers');
  assert.ok(afterRevoke.json.revokedViewerIds.includes('revoked-viewer'), 'publisher receives revoked viewer from shared database');
  assert.equal(afterRevoke.json.revokedViewerIds.includes('kept-viewer'), false, 'entitled viewer remains connected');
  setMembership(premier.user.id, Number(society.id), 2);
  await request(`/api/live/signaling?channel=${encodeURIComponent(publisher.channel)}&targetId=stale-viewer&after=0`, { cookie: premier.cookie });
  withDb(database => database.prepare('UPDATE live_signal_peers SET last_seen=? WHERE channel=? AND viewer_id=?').run(Date.now() - 11_000, publisher.channel, 'stale-viewer'));
  await delay(4_100);
  const afterStale = await request(`/api/live/signaling?channel=${encodeURIComponent(publisher.channel)}&targetId=publisher&sessionId=${encodeURIComponent(publisher.sessionId)}&after=0`, { cookie: owner.cookie });
  assertStatus(afterStale, 200, 'publisher reconciles a viewer that stopped polling');
  assert.ok(afterStale.json.revokedViewerIds.includes('stale-viewer'), 'stale viewer is closed by the server');
  assertStatus(await request('/api/owner/broadcast', { method: 'PATCH', cookie: otherAdmin.cookie, body: { title: 'Admin edited title', headliner: 'Another admin' } }), 200, 'another admin edits live title');
  assertStatus(await request(`/api/live/signaling?channel=${encodeURIComponent(publisher.channel)}&targetId=viewer&sessionId=${encodeURIComponent(publisher.sessionId)}&after=0`, { cookie: owner.cookie }), 200, 'publisher identity survives another admin edit');
  seedLiveState();

  await stopLocalServer();
  console.log(JSON.stringify({ status: 'PASS', mode: 'sqlite', checks: ['all_account_types_at_gate_0_and_2', 'gate_1_and_gate_3', 'locked_responses_without_media_secrets', 'media_and_signaling_403', 'view_as_and_session_spoofing', 'expired_and_canceled_memberships', 'mid_stream_revoke_and_public_restore', 'invite_preview_and_admission', 'guest_camera_channel_gate', 'chat_graphics_reactions_gifts_gate', 'publisher_signaling', 'cross_instance_revoke', 'stale_viewer_revoke', 'publisher_identity_isolated_from_admin_edits'], simulation: false, liveDatabase: false }));
} finally {
  await stopLocalServer();
  if (temporaryDb) await fsp.rm(dbPath, { force: true }).catch(() => {});
}
