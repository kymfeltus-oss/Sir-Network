import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import process from 'node:process';

const managedServer = !process.env.SIR_TEST_BASE_URL;
const port = Number(process.env.SIR_TEST_PORT || 3137);
const baseUrl = String(process.env.SIR_TEST_BASE_URL || `http://127.0.0.1:${port}`).replace(/\/$/, '');
const parsedBase = new URL(baseUrl);
if (!['127.0.0.1', 'localhost', '[::1]'].includes(parsedBase.hostname)) {
  throw new Error('Sprint 2 regression tests only run against a local host.');
}
if (!process.env.DATABASE_URL && !process.env.SIR_DB) {
  throw new Error('Set SIR_DB for SQLite or DATABASE_URL for a local PostgreSQL test instance.');
}
if (process.env.DATABASE_URL) {
  const databaseUrl = new URL(process.env.DATABASE_URL);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(databaseUrl.hostname)) {
    throw new Error('Sprint 2 regression tests refuse non-local PostgreSQL URLs.');
  }
}

const runId = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const password = 'Sprint2-local-test-password';

let server;
async function startLocalServer() {
  server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: 'test', SKIP_TEST_EMAILS: '1', DEV_AUTH_BYPASS: '0', SIR_LOCAL_AUTH_BYPASS: '0', SIR_TEST_BASE_URL: undefined },
    stdio: ['ignore', 'ignore', 'ignore']
  });
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const health = await fetch(`${baseUrl}/api/health`);
      if (health.status === 200 || health.status === 503) return;
    } catch { /* wait for the local server */ }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('Local Next server did not become reachable.');
}

async function stopLocalServer() {
  if (!server || server.killed) return;
  server.kill();
  await new Promise(resolve => setTimeout(resolve, 250));
}

function cookieFrom(response) {
  const values = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : [response.headers.get('set-cookie') || ''];
  return values.map(value => value.split(';', 1)[0]).find(value => value.startsWith('sir_session=')) || '';
}

async function request(path, { method = 'GET', cookie = '', body } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* status assertions do not need a body */ }
  return { response, json, cookie: cookieFrom(response) };
}

function assertStatus(result, status, label) {
  assert.equal(result.response.status, status, `${label}: expected ${status}, got ${result.response.status}`);
}

function assertPage(result, limit, label) {
  assert.equal(Array.isArray(result.json?.items), true, `${label}: items must be an array`);
  assert.equal(result.json.limit, limit, `${label}: limit must be echoed`);
  assert.equal(typeof result.json.has_more, 'boolean', `${label}: has_more must be boolean`);
  assert.ok(result.json.next === null || Number.isSafeInteger(Number(result.json.next)), `${label}: next must be a cursor`);
}

async function register(suffix) {
  const email = `sprint2-${suffix}-${runId}@example.test`;
  const result = await request('/api/register', {
    method: 'POST',
    body: {
      email,
      handle: `s2_${suffix}_${runId}`.slice(0, 30),
      name: `Sprint Two ${suffix}`,
      password,
      birthDate: '1990-01-01',
      termsAccepted: true,
      privacyAcknowledged: true
    }
  });
  assertStatus(result, 201, `register ${suffix}`);
  assert.equal(result.json?.verificationRequired, true, `register ${suffix}: verification should be required`);
  assert.equal(result.json?.email, email, `register ${suffix}: email should be echoed`);
  assert.equal(result.cookie, '', `register ${suffix}: must not issue a session cookie`);
  const login = await request('/api/login', { method: 'POST', body: { identifier: email, password } });
  assertStatus(login, 200, `login ${suffix} after registration`);
  assert.ok(login.cookie, `login ${suffix}: session cookie missing`);
  return login.cookie;
}

if (managedServer) await startLocalServer();

const root = await fetch(`${baseUrl}/`);
assert.equal(root.status, 200, 'root application');
assert.match(await root.text(), /SIR[. ]NETWORK/i, 'root must serve the SIR application');
const health = await request('/api/health');
if (health.response.status !== 200) throw new Error(`health probe failed: ${health.response.status} ${JSON.stringify(health.json)}`);
assertStatus(health, 200, 'health');
const anonymousMe = await request('/api/me');
assertStatus(anonymousMe, 401, 'anonymous /api/me');
const invalidMe = await request('/api/me', { cookie: 'sir_session=invalid-sprint2-session' });
assertStatus(invalidMe, 401, 'invalid /api/me');

const ownerCookie = await register('owner');
const viewerCookie = await register('viewer');
const ownerMe = await request('/api/me', { cookie: ownerCookie });
assertStatus(ownerMe, 200, 'authenticated /api/me');
assert.ok(ownerMe.json?.user?.id, 'authenticated /api/me: user missing');

const created = await Promise.all(Array.from({ length: 25 }, (_, index) => request('/api/records', {
  method: 'POST',
  cookie: ownerCookie,
  body: { kind: 'post', title: `Sprint 2 post ${index}`, body: `Concurrent body ${index}` }
})));
created.forEach((result, index) => assertStatus(result, 201, `concurrent record ${index}`));
const recordIds = created.map(result => Number(result.json?.id));
assert.equal(new Set(recordIds).size, recordIds.length, 'concurrent record ids must be unique');
assert.ok(recordIds.every(Number.isSafeInteger), 'concurrent record ids must be numeric');

const firstPage = await request('/api/records?limit=5');
assertStatus(firstPage, 200, 'records first page');
assertPage(firstPage, 5, 'records first page');
assert.equal(firstPage.json.items.length, 5, 'records first page size');
for (let index = 1; index < firstPage.json.items.length; index += 1) {
  assert.ok(Number(firstPage.json.items[index - 1].id) > Number(firstPage.json.items[index].id), 'records order must be deterministic');
}
assert.ok(firstPage.json.next, 'records first page must have a cursor');
const secondPage = await request(`/api/records?limit=5&before=${firstPage.json.next}`);
assertStatus(secondPage, 200, 'records second page');
assertPage(secondPage, 5, 'records second page');
assert.equal(new Set(firstPage.json.items.map(item => item.id).concat(secondPage.json.items.map(item => item.id))).size, 10, 'cursor pages must not overlap');
for (const query of ['0', '51', 'nope']) assertStatus(await request(`/api/records?limit=${query}`), 400, `invalid limit ${query}`);
assertStatus(await request('/api/records?before=nope'), 400, 'invalid cursor');

const targetId = Number(recordIds[0]);
const comment = await request(`/api/records/${targetId}/comments`, {
  method: 'POST',
  cookie: viewerCookie,
  body: { body: 'A complete Sprint 2 comment.' }
});
assertStatus(comment, 201, 'comment create');
assert.ok(comment.json?.id && comment.json?.record_id === targetId, 'comment identity payload');
assert.deepEqual(Object.keys(comment.json.author).sort(), ['avatar', 'handle', 'id', 'name'], 'comment author payload');
assert.equal(typeof comment.json.created_at, 'string', 'comment created_at payload');
const comments = await request(`/api/records/${targetId}/comments`);
assertStatus(comments, 200, 'comment list');
assert.ok(comments.json.some(item => item.id === comment.json.id && item.author?.id === comment.json.author.id), 'comment POST/GET serializer must match');

for (const kind of ['like', 'save', 'repost']) {
  const action = await request(`/api/records/${targetId}/action`, { method: 'POST', cookie: viewerCookie, body: { kind, active: true } });
  assertStatus(action, 200, `${kind} action`);
  assert.equal(action.json.active, true, `${kind} action active`);
}
assertStatus(await request(`/api/records/${targetId}/action`, { method: 'POST', cookie: viewerCookie, body: { kind: 'like', active: 'yes' } }), 400, 'invalid action active');
const engaged = await request(`/api/records/${targetId}`, { cookie: viewerCookie });
assertStatus(engaged, 200, 'engagement record');
for (const key of ['like_count', 'comment_count', 'repost_count', 'likes', 'comments', 'reposts']) assert.equal(typeof engaged.json[key], 'number', `${key} must be numeric`);
for (const key of ['viewer_liked', 'viewer_saved', 'viewer_reposted']) assert.equal(typeof engaged.json[key], 'boolean', `${key} must be boolean`);
assert.deepEqual(engaged.json.my_actions.sort(), ['like', 'repost', 'save'], 'legacy engagement actions must agree');

const socialPosts = await Promise.all(Array.from({ length: 8 }, (_, index) => request('/api/social/posts', {
  method: 'POST', cookie: ownerCookie,
  body: { title: `Social ${index}`, body: 'Social body', format: 'text', visibility: 'public', state: 'published' }
})));
socialPosts.forEach((result, index) => assertStatus(result, 201, `concurrent social post ${index}`));
assert.equal(new Set(socialPosts.map(result => result.json.id)).size, socialPosts.length, 'social post ids must be unique');

const deletable = await request('/api/social/posts', {
  method: 'POST', cookie: ownerCookie,
  body: { title: 'Delete me', body: 'Delete test', format: 'text', visibility: 'public', state: 'published' }
});
const deletableId = Number(deletable.json.id);
assertStatus(await request(`/api/records/${deletableId}/comments`, { method: 'POST', cookie: viewerCookie, body: { body: 'Cascade cleanup test.' } }), 201, 'delete comment fixture');
assertStatus(await request(`/api/records/${deletableId}/action`, { method: 'POST', cookie: viewerCookie, body: { kind: 'like', active: true } }), 200, 'delete action fixture');
assertStatus(await request(`/api/social/posts/${deletableId}`, { method: 'DELETE', cookie: viewerCookie }), 403, 'non-owner delete');
const deleted = await request(`/api/social/posts/${deletableId}/archive`, { method: 'POST', cookie: ownerCookie, body: {} });
assertStatus(deleted, 200, 'owner delete');
assert.equal(deleted.json.deleted, true, 'unreported owner delete should remove content');
assertStatus(await request(`/api/social/posts/${deletableId}`), 404, 'deleted content unavailable');

const reported = await request('/api/records', {
  method: 'POST', cookie: ownerCookie,
  body: { kind: 'post', title: 'Reported owner content', body: 'Retain audit evidence.' }
});
const reportedId = Number(reported.json.id);
assertStatus(await request(`/api/records/${reportedId}/report`, { method: 'POST', cookie: viewerCookie, body: { reason: 'Sprint 2 audit retention test' } }), 200, 'report');
const archived = await request(`/api/records/${reportedId}`, { method: 'DELETE', cookie: ownerCookie });
assertStatus(archived, 200, 'reported owner delete');
assert.equal(archived.json.archived, true, 'reported content must be archived');

await stopLocalServer();
console.log(JSON.stringify({
  mode: process.env.DATABASE_URL ? 'postgres' : 'sqlite',
  checks: ['auth', 'atomic_record_ids', 'pagination', 'comments', 'engagement', 'social_post_ids', 'owner_delete', 'moderation_tombstone'],
  status: 'PASS'
}));
