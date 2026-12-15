import assert from 'node:assert/strict';
import fs from 'node:fs';

const file = 'public/sandbox-ui.js';
const source = fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n');

function block(text, start, end) {
  const startAt = text.indexOf(start);
  const endAt = text.indexOf(end, startAt + start.length);
  assert.notEqual(startAt, -1, `missing block: ${start}`);
  assert.notEqual(endAt, -1, `missing block end: ${end}`);
  return text.slice(startAt, endAt);
}

const chat = block(source, '/* Society Live broadcast chat:', '/* Discover invitation:');
const stage = block(source, '/* Society Live: server-gated Mux playback', '/* Expose the persisted production cockpit');
const discover = block(source, '/* Discover invitation:', '/* Society Live: server-gated Mux playback');

assert.match(discover, /provider-backed Live status only/);
assert.match(discover, /api\('live\/spotlight'\)/, 'Discover must use the provider-backed spotlight endpoint');
assert.match(discover, /setInterval\(\(\)=>\{[\s\S]*?,30000\)/, 'Discover cadence must be 30 seconds');
assert.match(discover, /if\(!screen\.isConnected\|\|!discover\(\)\)\{destroy\(\);return\}/, 'Discover must clean up when leaving');
assert.match(discover, /clearInterval\(poll\)/, 'Discover timer must be cleaned up');
assert.doesNotMatch(discover, /fallback|PLAYING FROM LIBRARY|ADMIN VIDEO LIBRARY|random admin-library/i, 'Discover must not contain a library fallback mode');
assert.equal((chat.match(/api\(['"]stream\/status['"]\)/g) || []).length, 0, 'chat must not poll stream/status');
assert.equal((stage.match(/api\(['"]stream\/status['"]\)/g) || []).length, 1, 'stage must own stream/status');
assert.match(chat, /api\('live\/chat\?broadcast_id=/, 'chat must use the chat endpoint');
assert.match(chat, /setInterval\([\s\S]*?,5000\)/, 'chat cadence must remain 5 seconds');
assert.match(chat, /clearInterval\(timer\)/, 'chat timer must be cleaned up');
assert.match(chat, /if\(!liveRoute\(\)\)\{destroy\(\);return\}/, 'chat must clean up when leaving Live');
assert.match(chat, /shell===mounted/, 'chat must guard against duplicate mounts');
assert.match(stage, /setInterval\([\s\S]*?,30000\)/, 'stage cadence must be 30 seconds');
assert.doesNotMatch(stage, /setInterval\([\s\S]*?,5000\)/, 'stage must not use chat cadence');
assert.match(stage, /dataset\.liveAuthorized/, 'stage must publish authorization state');
assert.match(stage, /dataset\.liveBroadcastId/, 'stage must publish broadcast identity');
assert.match(stage, /clearInterval\(poll\)/, 'stage timer must be cleaned up');
assert.match(stage, /if\(!currentLive\(\)\)\{destroy\(\);return\}/, 'stage must clean up when leaving Live');
assert.match(stage, /if\(current\)\{main\.prepend\(current\);return\}/, 'stage must reuse its shell across re-render');

console.log('live polling source regression: PASS');
console.log(JSON.stringify({
  discoverProviderBacked: true,
  discoverIntervalMs: 30000,
  discoverCleanup: true,
  stageStatusOwnerCount: 1,
  chatStatusOwnerCount: 0,
  stageIntervalMs: 30000,
  chatIntervalMs: 5000,
  stageCleanup: true,
  chatCleanup: true,
  duplicateMountGuards: true,
}));
