import assert from 'node:assert/strict';
import fs from 'node:fs';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createTestAccount } from './lib/test-account.mjs';

if (process.env.DATABASE_URL || process.env.DATABASE_URL_DATABASE_URL || process.env.DATABASE_URL_POSTGRES_URL || process.env.POSTGRES_URL) {
  throw new Error('Social SQLite contract tests refuse a configured PostgreSQL URL. Use a disposable local database only.');
}

const managedServer = !process.env.SIR_TEST_BASE_URL;
const port = Number(process.env.SIR_TEST_PORT || 3139);
const baseUrl = String(process.env.SIR_TEST_BASE_URL || `http://127.0.0.1:${port}`).replace(/\/$/, '');
const parsedBase = new URL(baseUrl);
if (!['127.0.0.1', 'localhost', '[::1]'].includes(parsedBase.hostname)) throw new Error('Social SQLite tests only run against a local host.');

const temporaryDb = !process.env.SIR_DB;
const dbPath = process.env.SIR_DB || path.join(os.tmpdir(), `sir-social-contract-${process.pid}-${Date.now()}.sqlite3`);
const runId = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const password = 'Social-local-test-password1';
let server;

function cookieFrom(response) {
  const values = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [response.headers.get('set-cookie') || ''];
  return values.map(value => value.split(';', 1)[0]).find(value => value.startsWith('sir_session=')) || '';
}

async function request(route, { method = 'GET', cookie = '', body } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  const response = await fetch(`${baseUrl}${route}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const raw = await response.text();
  let json = null;
  try { json = raw ? JSON.parse(raw) : null; } catch { /* status assertions do not need a body */ }
  return { response, json, cookie: cookieFrom(response) };
}

async function multipart(route, cookie, file) {
  const form = new FormData();
  form.set('file', file);
  const response = await fetch(`${baseUrl}${route}`, { method: 'POST', headers: { cookie }, body: form });
  const json = await response.json();
  return { response, json };
}

function assertStatus(result, status, label) {
  assert.equal(result.response.status, status, `${label}: expected ${status}, got ${result.response.status}`);
}

async function register(label) {
  const email = `${label}-${runId}@example.test`;
  const user = await createTestAccount({ baseUrl, dbPath, email, handle: `${label}_${runId}`.slice(0, 30), name: `Social ${label}`, password });
  const login = await request('/api/login', { method: 'POST', body: { identifier: email, password } });
  assertStatus(login, 200, `login ${label} after registration`);
  assert.ok(login.cookie, `login ${label}: session cookie missing`);
  return { cookie: login.cookie, user };
}

async function startLocalServer() {
  const nextBin = path.join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next');
  const win = process.platform === 'win32';
  const command = win ? `""${process.execPath}" "${nextBin}" start --hostname 127.0.0.1 --port ${port}"` : '';
  server = spawn(win ? (process.env.ComSpec || 'cmd.exe') : process.execPath, win ? ['/d', '/c', command] : [nextBin, 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: process.cwd(),
    // Keep Next's .env.local deployment URL from replacing the disposable SQLite database in this contract test.
    env: { ...process.env, NODE_ENV: 'test', SKIP_TEST_EMAILS: '1', DEV_AUTH_BYPASS: '0', SIR_LOCAL_AUTH_BYPASS: '0', SIR_DB: dbPath, DATABASE_URL: '', DATABASE_URL_DATABASE_URL: '', DATABASE_URL_POSTGRES_URL: '', POSTGRES_URL: '', BLOB_READ_WRITE_TOKEN: '', BLOB_STORE_ID: '', VERCEL: '', VERCEL_ENV: '' },
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
    windowsVerbatimArguments: win
  });
  server.stderr.on('data', chunk => process.stderr.write(String(chunk)));
  server.on('exit', (code, signal) => { if (code !== 0) console.error(`Local Social test server exited (${code ?? signal}).`); });
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const health = await fetch(`${baseUrl}/api/health`);
      if (health.status === 200 || health.status === 503) { await new Promise(resolve => setTimeout(resolve, 1000)); return; }
    } catch { /* wait for Next */ }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('Local Social test server did not become reachable.');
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

try {
  if (managedServer) await startLocalServer();

  const root = await fetch(`${baseUrl}/social`);
  assert.equal(root.status, 200, 'Social workspace root');
  assert.match(await root.text(), /SIR\.\s*NETWORK/i, 'Social workspace brand');
  assertStatus(await request('/api/health'), 200, 'health');
  assertStatus(await request('/api/me'), 401, 'anonymous /api/me');

  const owner = await register('owner');
  const viewer = await register('viewer');
  const people = await request(`/api/social/accounts?q=${encodeURIComponent('Social')}`, { cookie: owner.cookie });
  assertStatus(people, 200, 'account search');
  assert.ok(people.json.items.length >= 2, 'account search must return persisted accounts');

  const privateProfile = await request('/api/social/profile', { method: 'PUT', cookie: viewer.cookie, body: { name: 'Social viewer', bio: 'Private', website: '', private: true } });
  assertStatus(privateProfile, 200, 'private profile update');
  const privateCard = await request(`/api/social/accounts/${viewer.user.handle}`, { cookie: owner.cookie });
  assertStatus(privateCard, 200, 'private account card');
  assert.equal(privateCard.json.private, true, 'private account flag');
  assert.equal(privateCard.json.can_view, false, 'private account visibility');

  const requestFollow = await request(`/api/social/accounts/${viewer.user.id}/follow`, { method: 'POST', cookie: owner.cookie, body: { active: true } });
  assertStatus(requestFollow, 200, 'private follow request');
  assert.equal(requestFollow.json.requested, true, 'private follow request state');
  const pending = await request('/api/social/follow-requests', { cookie: viewer.cookie });
  assertStatus(pending, 200, 'follow request list');
  assert.equal(pending.json.items.length, 1, 'one pending follow request');
  assertStatus(await request(`/api/social/follow-requests/${pending.json.items[0].id}/accept`, { method: 'POST', cookie: viewer.cookie, body: {} }), 200, 'follow request accept');

  const post = await request('/api/social/posts', { method: 'POST', cookie: viewer.cookie, body: { title: 'Persisted post', body: 'Visible after follow acceptance.', format: 'text', visibility: 'public' } });
  assertStatus(post, 201, 'social post');
  const privatePosts = await request(`/api/social/accounts/${viewer.user.handle}/posts`, { cookie: owner.cookie });
  assertStatus(privatePosts, 200, 'private account posts after follow');
  assert.equal(privatePosts.json.items.length, 1, 'accepted follower can view private posts');

  assertStatus(await request('/api/social/messages/preferences', { method: 'PUT', cookie: viewer.cookie, body: { mode: 'all' } }), 200, 'message preference');
  const sent = await request(`/api/social/messages/${viewer.user.id}`, { method: 'POST', cookie: owner.cookie, body: { body: 'Persisted message.' } });
  assertStatus(sent, 201, 'message send');
  const conversations = await request('/api/social/messages', { cookie: viewer.cookie });
  assertStatus(conversations, 200, 'conversation list');
  assert.equal(conversations.json.items.length, 1, 'conversation persisted');
  const messageId = Number(conversations.json.items[0].last.id);
  assertStatus(await request(`/api/social/messages/${owner.user.id}/read`, { method: 'POST', cookie: viewer.cookie, body: {} }), 200, 'message read');
  assertStatus(await request(`/api/social/messages/${messageId}/report`, { method: 'POST', cookie: viewer.cookie, body: { reason: 'Test-only moderation report.' } }), 200, 'message report');
  const notices = await request('/api/social/notices', { cookie: viewer.cookie });
  assertStatus(notices, 200, 'activity list');
  assert.ok(notices.json.items.some(item => item.kind === 'message'), 'message notice persisted');
  const shared = await request(`/api/social/messages/${viewer.user.id}`, { method: 'POST', cookie: owner.cookie, body: { kind: 'share', shared_record_id: post.json.id, body: 'Shared from the feed.' } });
  assertStatus(shared, 201, 'post share to DM');

  const poll = await request('/api/social/posts', { method: 'POST', cookie: owner.cookie, body: { title: 'Real poll', body: 'Choose one.', format: 'poll', visibility: 'public', options: ['Gospel', 'Culture'] } });
  assertStatus(poll, 201, 'poll create');
  const feed = await request('/api/social/feed?view=all', { cookie: owner.cookie });
  assertStatus(feed, 200, 'social feed');
  const pollItem = feed.json.items.find(item => item.id === poll.json.id);
  assert.ok(pollItem, 'poll appears in feed');
  const vote = await request(`/api/social/polls/${poll.json.id}/vote`, { method: 'POST', cookie: viewer.cookie, body: { choice: 1 } });
  assertStatus(vote, 200, 'poll vote');
  assert.equal(vote.json.my_vote, 1, 'poll vote persisted');
  const votedFeed = await request('/api/social/feed?view=all', { cookie: viewer.cookie });
  assert.equal(votedFeed.json.items.find(item => item.id === poll.json.id).social.votes[1], 1, 'poll totals hydrate in feed');

  const circle = await request('/api/social/circles', { method: 'POST', cookie: owner.cookie, body: { name: 'Real Circle', description: 'Persisted audience.', visibility: 'public' } });
  assertStatus(circle, 201, 'circle create');
  assertStatus(await request(`/api/social/circles/${circle.json.id}/join`, { method: 'POST', cookie: viewer.cookie, body: {} }), 200, 'circle join');
  const circlePost = await request('/api/social/posts', { method: 'POST', cookie: owner.cookie, body: { title: 'Circle post', body: 'Members only in this circle.', format: 'text', visibility: 'circle', circleId: circle.json.id } });
  assertStatus(circlePost, 201, 'circle post');
  const circleFeed = await request(`/api/social/feed?view=circle&circle=${circle.json.id}`, { cookie: viewer.cookie });
  assertStatus(circleFeed, 200, 'circle feed');
  assert.equal(circleFeed.json.items.length, 1, 'circle post persisted');
  assertStatus(await request(`/api/social/circles/${circle.json.id}/leave`, { method: 'POST', cookie: viewer.cookie, body: {} }), 200, 'circle leave');

  const uploaded = await multipart('/api/social/media', owner.cookie, new File([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])], 'social.png', { type: 'image/png' }));
  assertStatus(uploaded, 201, 'binary media upload');
  const mediaPost = await request('/api/social/posts', { method: 'POST', cookie: owner.cookie, body: { title: 'Media post', body: 'Durable bytes.', format: 'photo', visibility: 'public', media: [uploaded.json.id] } });
  assertStatus(mediaPost, 201, 'media post');
  const mediaResponse = await fetch(`${baseUrl}${uploaded.json.url}`, { headers: { cookie: owner.cookie } });
  assert.equal(mediaResponse.status, 200, 'media retrieval');
  assert.equal((await mediaResponse.arrayBuffer()).byteLength, 8, 'media bytes persisted');

  const seenBy = async (url, cookie = '') => (await fetch(`${baseUrl}${url}`, { headers: { cookie } })).status;
  const picture = async (kind, show = false) => {
    const form = new FormData();
    if (show) form.set('show', '1');
    form.set('file', new File([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])], 'me.png', { type: 'image/png' }));
    form.set('kind', kind);
    const response = await fetch(`${baseUrl}/api/users/me/avatar`, { method: 'POST', headers: { cookie: owner.cookie }, body: form });
    assert.equal(response.status, 200, `${kind} upload`);
    return (await response.json())[`${kind}_url`];
  };
  const firstPicture = await picture('avatar');
  const savedCover = await picture('cover');
  assert.equal(await seenBy(savedCover, owner.cookie), 200, 'a member sees a cover they have not shown');
  assert.equal(await seenBy(savedCover, viewer.cookie), 404, 'another member does not see a cover that is not shown');
  assert.equal(await seenBy(savedCover), 404, 'nor does a signed-out visitor');
  const cover = await picture('cover', true);
  for (const url of [firstPicture, cover]) {
    assert.equal(await seenBy(url, viewer.cookie), 200, 'another member sees a profile picture and a cover that is shown');
    assert.equal(await seenBy(url), 200, 'a signed-out visitor sees a profile picture and a cover that is shown');
    assert.equal((await fetch(`${baseUrl}/_next/image?url=${encodeURIComponent(url)}&w=640&q=75`)).status, 400, 'the image resizer, which keeps copies, does not read member files');
  }
  const secondPicture = await picture('avatar');
  assert.equal(await seenBy(secondPicture, viewer.cookie), 200, 'another member sees the new profile picture');
  assert.equal(await seenBy(firstPicture, viewer.cookie), 404, 'a replaced profile picture is private again');
  const unposted = await multipart('/api/social/media', owner.cookie, new File([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])], 'private.png', { type: 'image/png' }));
  assert.equal(await seenBy(unposted.json.url, viewer.cookie), 404, 'an unposted file stays private');
  await request('/api/social/profile', { method: 'PUT', cookie: viewer.cookie, body: { name: 'Social viewer', bio: 'Private', website: '', private: true, avatar: unposted.json.url } });
  assert.equal(await seenBy(unposted.json.url, viewer.cookie), 404, "naming another member's file as a profile picture does not open it");

  const story = await request('/api/social/stories', { method: 'POST', cookie: owner.cookie, body: { title: 'Story', body: 'A real story.', media: [uploaded.json.id] } });
  assertStatus(story, 201, 'Story create');
  const stories = await request('/api/social/stories', { cookie: viewer.cookie });
  assertStatus(stories, 200, 'Story list');
  assert.ok(stories.json.items.some(item => item.id === story.json.id), 'Story persisted');
  assertStatus(await request(`/api/social/stories/${story.json.id}/view`, { method: 'POST', cookie: viewer.cookie, body: {} }), 200, 'Story view');
  const highlight = await request('/api/social/highlights', { method: 'POST', cookie: owner.cookie, body: { title: 'Real moments', story_ids: [story.json.id] } });
  assertStatus(highlight, 201, 'highlight create');
  assertStatus(await request('/api/social/highlights', { cookie: owner.cookie }), 200, 'highlight list');
  assertStatus(await request(`/api/social/stories/${story.json.id}/reply`, { method: 'POST', cookie: viewer.cookie, body: { body: 'Story reply.' } }), 201, 'Story reply');
  assertStatus(await request(`/api/social/highlights/${highlight.json.id}/items/${story.json.id}`, { method: 'DELETE', cookie: owner.cookie }), 200, 'highlight item removal');
  assertStatus(await request(`/api/social/highlights/${highlight.json.id}`, { method: 'DELETE', cookie: owner.cookie }), 200, 'highlight delete');
  assertStatus(await request(`/api/social/stories/${story.json.id}`, { method: 'DELETE', cookie: owner.cookie }), 200, 'Story archive');
  const archive = await request('/api/social/stories/archive', { cookie: owner.cookie });
  assert.ok(archive.json.items.some(item => item.id === story.json.id), 'Story archive persisted');

  const draft = await request('/api/social/drafts', { method: 'POST', cookie: owner.cookie, body: { title: 'Server draft', body: 'Not published.', format: 'text' } });
  assertStatus(draft, 201, 'draft create');
  const drafts = await request('/api/social/drafts', { cookie: owner.cookie });
  assertStatus(drafts, 200, 'draft list');
  assert.ok(drafts.json.items.some(item => item.id === draft.json.id && item.state === 'draft'), 'draft remains server-side and unpublished');
  const due = Math.floor(Date.now() / 1000) + 120;
  const scheduled = await request('/api/social/schedule', { method: 'POST', cookie: owner.cookie, body: { title: 'Scheduled post', body: 'Queued on server.', format: 'text', due } });
  assertStatus(scheduled, 201, 'schedule create');
  const schedule = await request('/api/social/schedule', { cookie: owner.cookie });
  assertStatus(schedule, 200, 'schedule list');
  assert.ok(schedule.json.items.some(item => item.id === scheduled.json.id), 'schedule persisted');

  const analytics = await request('/api/social/analytics', { cookie: owner.cookie });
  assertStatus(analytics, 200, 'creator analytics');
  for (const key of ['posts', 'likes', 'comments', 'followers', 'story_views']) assert.equal(typeof analytics.json[key], 'number', `analytics ${key}`);

  assertStatus(await request(`/api/social/accounts/${viewer.user.id}/block`, { method: 'POST', cookie: owner.cookie, body: { active: true } }), 200, 'account block');
  const blockedPeople = await request(`/api/social/accounts?q=${encodeURIComponent(viewer.user.handle)}`, { cookie: owner.cookie });
  assert.equal(blockedPeople.json.items.length, 0, 'blocked account hidden from search');
  assertStatus(await request(`/api/social/accounts/${viewer.user.id}/block`, { method: 'POST', cookie: owner.cookie, body: { active: false } }), 200, 'account unblock');
  console.log(JSON.stringify({ status: 'PASS', mode: 'sqlite', checks: ['real_account_search', 'private_follow_requests', 'privacy_visibility', 'messages_read_report', 'dm_post_sharing', 'activity', 'polls', 'circles', 'circle_leave', 'binary_media', 'profile_pictures', 'stories', 'story_replies', 'highlights', 'server_drafts', 'scheduling', 'creator_analytics', 'blocking'], simulation: false, demoData: false, browserOnlyPersistence: false }));
} finally {
  await stopLocalServer();
  if (temporaryDb) await fsp.rm(dbPath, { force: true }).catch(() => {});
}
