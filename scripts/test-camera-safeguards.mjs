/* The camera page's safeguards, without a browser: picture work never holds up the live's own messages, it steps down on
   a slow device, and the host is told apart preview, on air and viewers really getting video. Run: npm run test:camera */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const camera = (file) => import(pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../app/owner/publish/camera', file)).href);
const { FrameClock, LoadGovernor, restAfter } = await camera('frameClock.ts');
const { hostConnection } = await camera('hostConnection.ts');
const { StageReader, MAX_BEHIND_MS } = await camera('liveRecording/stageReader.ts');

let failures = 0;
const check = (name, ok, got) => { if (!ok) failures += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${JSON.stringify(got)}`}`); };

/** One page thread: tasks run in the order they arrive, and drawing takes `cost` ms. Returns how late the live's own
    message, sent every 750 ms, was handled, and the pictures per second. */
function simulate(cost, seconds, drive) {
  let now = 0;
  let order = 0;
  const queue = [];
  const post = (at, run) => { queue.push({ at, order: order += 1, run }); };
  const waits = [];
  let pictures = 0;
  const draw = () => { now += cost(now); pictures += 1; };
  drive({ post, draw, now: () => now });
  for (let at = 750; at < seconds * 1000; at += 750) post(at, () => waits.push(now - at));
  while (queue.length && now < seconds * 1000) {
    queue.sort((a, b) => a.at - b.at || a.order - b.order);
    const task = queue.shift();
    now = Math.max(now, task.at);
    task.run();
  }
  return { worst: Math.round(Math.max(...waits)), answered: waits.length, expected: Math.ceil((seconds * 1000) / 750) - 1, fps: Math.round(pictures / seconds) };
}
const oldClock = ({ post, draw, now }) => {
  let last = 0;
  const tick = () => { if (now() - last < (1000 / 30) * 0.6) return; last = now(); draw(); };
  for (let at = 1000 / 30; at < 120_000; at += 1000 / 30) post(at, tick);
};
const newClock = ({ post, draw, now }) => {
  const rates = [30, 24, 20, 15];
  const governor = new LoadGovernor(rates);
  let due = 0;
  const ask = (delay) => { due = now() + delay; post(due, tick); };
  const tick = () => { const started = now(); const late = started - due; draw(); governor.record(now() - started, late, now()); ask(restAfter(now() - started, governor.frameMs, 0.65)); };
  ask(governor.frameMs);
};
for (const ms of [40, 60, 150]) {
  const before = simulate(() => ms, 60, oldClock);
  const after = simulate(() => ms, 60, newClock);
  check(`pictures of ${ms} ms: the old clock starves the live's messages (this test can see the fault)`, before.worst > 5_000 || before.answered < before.expected / 2, before);
  check(`pictures of ${ms} ms: every message is handled within one picture`, after.answered >= after.expected - 1 && after.worst <= ms + 5, after);
}
const quick = simulate(() => 10, 60, newClock);
check('a quick device keeps 30 pictures a second', quick.fps >= 29, quick);
const burst = simulate((now) => (now > 20_000 && now < 24_000 ? 900 : 10), 60, newClock);
check('a bad moment of 900 ms pictures delays a message by one picture at most, then recovers', burst.worst <= 905 && burst.answered >= burst.expected - 1, burst);

// The steps.
const run = (governor, work, late, ms, from = 0) => { const changes = []; for (let now = from; now < from + ms; now += Math.max(governor.frameMs, work + work * 0.65)) { const change = governor.record(work, late, now); if (change) changes.push(change); } return changes; };
let governor = new LoadGovernor([30, 24, 20, 15]);
check('a quick device never steps down', run(governor, 12, 0, 60_000).length === 0 && governor.level === 0);
check('one slow picture is not a reason to step down', governor.record(400, 0, 61_000) === null && run(governor, 12, 0, 10_000, 61_000).length === 0 && governor.level === 0);
governor = new LoadGovernor([30, 24, 20, 15]);
run(governor, 200, 0, 20_000);
check('a very slow device reaches the last step within 20 s and is reported', governor.level === 3 && governor.struggling, governor);
governor = new LoadGovernor([30, 24, 20, 15]);
check('a page that is late for other reasons steps down too', run(governor, 5, 200, 6_000)[0] === 'lower', governor);
const level = governor.level;
check('it steps back up only after a long calm', run(governor, 5, 0, 20_000, 10_000).length === 0 && governor.level === level);
const swings = run(governor, 5, 0, 120_000, 30_000);
check('and then returns to full rate within two minutes', governor.level === 0 && swings.every((change) => change === 'raise'), swings);
let ups = 0;
governor = new LoadGovernor([30, 24, 20, 15]);
for (let now = 0; now < 1_800_000; now += 33) if (governor.record(governor.level === 0 ? 30 : 5, 0, now) === 'raise') ups += 1;
check('a device that is only just too slow does not swing up and down', ups <= 6, ups);

// The real clock, with a worker that only answers when asked.
const asked = [];
globalThis.window = globalThis;
globalThis.Worker = class { postMessage(ms) { asked.push(ms); this.waiting = true; Worker.last = this; } terminate() { this.ended = true; } answer() { this.waiting = false; this.onmessage(); } };
let drawn = 0;
const clock = new FrameClock({ draw: () => { drawn += 1; if (drawn === 2) throw new Error('one bad picture'); }, frameMs: () => 33, restShare: 0.65 });
Worker.last.answer();
check('asks for the next picture only after the last one', drawn === 1 && asked.length === 2, asked);
try { Worker.last.answer(); } catch { /* The error is for the caller. */ }
check('keeps going after a picture that failed', asked.length === 3, asked);
clock.stop();
Worker.last.onmessage();
check('stops for good', drawn === 2 && asked.length === 3 && Worker.last.ended, { drawn, asked });

// Recording waits for a graphics processor that is behind, instead of piling up more pictures.
{
  let sent = [];
  globalThis.OffscreenCanvas = class {};
  globalThis.createImageBitmap = async () => ({ close() {} });
  globalThis.Worker = class { constructor() { Worker.stage = this; } postMessage(message) { sent.push(message); } terminate() { this.ended = true; } };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  const reader = new StageReader({ width: 1280, height: 720 });
  const start = performance.now() + 1_000;
  check('recording: draws freely at first', reader.ready(start));
  reader.drawn(start);
  await settle();
  check('recording: asks in the background whether pictures are really drawn', sent.length === 1 && !sent[0].jpeg && sent[0].width <= 16, sent);
  check('recording: a short wait changes nothing', reader.ready(start + MAX_BEHIND_MS - 1));
  check('recording: stops drawing while the graphics processor is behind', !reader.ready(start + MAX_BEHIND_MS + 1));
  Worker.stage.onmessage({ data: { id: sent[0].id, blob: null } });
  await settle();
  check('recording: draws again once it has caught up', reader.ready(start + 5_000));
  const photo = reader.jpeg();
  await settle();
  check('recording: the thumbnail is read by the worker, not the page', sent.length === 2 && sent[1].jpeg && sent[1].width === 1280, sent);
  Worker.stage.onmessage({ data: { id: sent[1].id, blob: 'picture' } });
  check('recording: the thumbnail arrives', await photo === 'picture');
  const late = reader.jpeg();
  await settle();
  reader.close();
  check('recording: closing never leaves a thumbnail waiting', await late === null && await reader.jpeg() === null && Worker.stage.ended);
}

// What the host is told.
const at = (over) => hostConnection({ publishing: true, onAir: true, sinceSiteMs: 800, watching: 0, receiving: 0, waitingMs: 0, ...over });
check('preview only', at({ publishing: false, onAir: false }).badge === 'CAMERA PREVIEW');
check('camera ready, not on air', at({ onAir: false }).badge === 'CAMERA READY' && at({ onAir: false }).level === 'ok');
check('on air with nobody there', at({}).badge === 'LIVE' && at({}).level === 'ok');
check('viewers still connecting', at({ watching: 2, waitingMs: 5_000 }).level === 'waiting' && at({ watching: 2 }).badge === 'LIVE');
check('the incident: viewers there, none getting video, is not shown as LIVE', at({ watching: 2, waitingMs: 20_000 }).badge === 'NO VIDEO OUT' && at({ watching: 2, waitingMs: 20_000 }).level === 'trouble');
check('the incident: the page cannot reach the site', at({ sinceSiteMs: 8_000 }).badge === 'NO VIDEO OUT');
check('viewers who already have video keep it when the site is lost', at({ sinceSiteMs: 8_000, watching: 2, receiving: 2 }).badge === 'LIVE' && at({ sinceSiteMs: 8_000, receiving: 2 }).level === 'trouble');
check('some of the viewers', at({ watching: 3, receiving: 2 }).text === '2 of 3 viewers getting your video.');
check('all viewers', at({ watching: 1, receiving: 1 }).text === '1 viewer getting your video.' && at({ watching: null, receiving: 1 }).level === 'ok');

console.log(failures ? `${failures} failed` : 'All camera safeguard checks passed');
process.exitCode = failures ? 1 : 0;
