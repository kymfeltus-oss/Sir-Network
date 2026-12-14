import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const file = 'public/sandbox-ui.js';
const source = fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
const baseline = execFileSync('git', ['show', '9163e62813d6aa58144d73515c5e7a5f5ca06d59:public/sandbox-ui.js'], { encoding: 'utf8' }).replaceAll('\r\n', '\n');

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
const baselineDiscover = block(baseline, '/* Discover invitation:', '/* Society Live: server-gated Mux playback');

assert.equal(discover, baselineDiscover, 'Discover polling block changed');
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
  discoverUnchanged: true,
  stageStatusOwnerCount: 1,
  chatStatusOwnerCount: 0,
  stageIntervalMs: 30000,
  chatIntervalMs: 5000,
  stageCleanup: true,
  chatCleanup: true,
  duplicateMountGuards: true,
}));
