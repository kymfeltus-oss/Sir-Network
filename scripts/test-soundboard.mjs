/* The soundboard in a real browser: the page's own mixer, sent over a real connection, with a steady 440 Hz tone as the
   microphone. Needs Chrome (CHROME_PATH if it is somewhere unusual). SOUNDS_FOLDER names the private folder with the sound
   files; without it, generated ones stand in and loudness is not judged. FFmpeg, when installed, measures loudness. */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const camera = path.join(root, 'app/owner/publish/camera');
const lengths = { 'praise-break': 10, 'praise-teaser': 20, applause: 5, ooooh: 3, ahhhh: 3, laughter: 5, gasp: 2 };
const soundFiles = Object.keys(lengths).map((name) => path.join(process.env.SOUNDS_FOLDER || root, `${name}.mp3`));
const realSounds = soundFiles.every((file) => fs.existsSync(file));
const chromePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((file) => file && fs.existsSync(file));
if (!chromePath) { console.error('Chrome was not found. Set CHROME_PATH.'); process.exit(1); }

let failures = 0;
const check = (name, ok, got) => { if (!ok) failures += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${got === undefined ? '' : `  ${JSON.stringify(got)}`}`); };

/** A stand-in sound: a quiet tone of the same length. */
function tone(seconds) {
  const rate = 8_000;
  const data = Buffer.alloc(rate * seconds * 2);
  for (let i = 0; i < rate * seconds; i += 1) data.writeInt16LE(Math.round(6_000 * Math.sin((i / rate) * 2 * Math.PI * 900)), i * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

async function inPage() {
  const { SoundboardMixer, loadSound } = await import('/m/soundboard/SoundboardMixer');
  const { RecordingAudio } = await import('/m/recordingAudio');
  const { readVolumes, ceilingCurve, volumeGain, SOUNDS } = await import('/m/soundboard/sounds');
  const results = []; const began = performance.now();
  const check = (name, ok, got) => results.push({ name, ok: Boolean(ok), got, at: Math.round((performance.now() - began) / 1000) });
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const FULL = Object.fromEntries(SOUNDS.map(({ id }) => [id, 1]));
  const REACTIONS = SOUNDS.filter(({ kind }) => kind === 'reaction').map(({ id }) => id);

  // Everything made is counted.
  const made = { contexts: [], live: new Map() }; const playing = (audio) => made.live.get(audio) ?? 0;
  const Native = window.AudioContext;
  window.AudioContext = class extends Native {
    constructor(...args) { super(...args); made.contexts.push(this); }
    createBufferSource() { const node = super.createBufferSource(); made.live.set(this, playing(this) + 1); node.addEventListener('ended', () => made.live.set(this, playing(this) - 1)); return node; }
  };
  const lab = new Native({ sampleRate: 48000 });
  await lab.resume();
  const microphone = (level = 0.1) => {
    const source = lab.createOscillator(); source.frequency.value = 440;
    const gain = lab.createGain(); gain.gain.value = level;
    const out = lab.createMediaStreamDestination();
    source.connect(gain).connect(out); source.start();
    return out.stream.getAudioTracks()[0];
  };
  /** Collects a track's samples (one channel) until stopped. */
  const capture = (track, stereo = false) => {
    const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
    const parts = []; const both = []; let rate = 48000; let on = true;
    const done = (async () => { while (on) { const { value, done: over } = await reader.read(); if (over) break; rate = value.sampleRate; const part = new Float32Array(value.numberOfFrames); value.copyTo(part, { planeIndex: 0, format: 'f32-planar' }); if (stereo) { const right = new Float32Array(value.numberOfFrames); value.copyTo(right, { planeIndex: value.numberOfChannels - 1, format: 'f32-planar' }); both.push(part, right); } parts.push(part); value.close(); } })();
    const joined = () => { const all = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0)); let at = 0; for (const part of parts) { all.set(part, at); at += part.length; } return all; };
    return { both, seconds: () => parts.reduce((sum, part) => sum + part.length, 0) / rate, rate: () => rate, stop: async () => { on = false; await Promise.race([done, wait(300)]); return joined(); }, joined };
  };
  /** The level of one pitch in each 40 ms, dB. */
  const pitch = (samples, rate, hz = 440, from = 0, to = samples.length / rate) => {
    const size = Math.round(rate * 0.04); const levels = [];
    for (let at = Math.round(from * rate); at + size <= Math.min(samples.length, to * rate); at += size) {
      let re = 0; let im = 0;
      for (let i = 0; i < size; i += 1) { const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size); re += w * samples[at + i] * Math.cos((2 * Math.PI * hz * i) / rate); im += w * samples[at + i] * Math.sin((2 * Math.PI * hz * i) / rate); }
      levels.push(20 * Math.log10((4 * Math.hypot(re, im)) / size + 1e-7));
    }
    return levels;
  };
  const rms = (samples, rate, from, to) => { let sum = 0; const a = Math.round(from * rate); const b = Math.min(samples.length, Math.round(to * rate)); for (let i = a; i < b; i += 1) sum += samples[i] ** 2; return 10 * Math.log10(sum / Math.max(1, b - a) + 1e-12); };
  const send = (name, samples) => fetch(`/samples?name=${name}`, { method: 'POST', body: samples.buffer });
  const round = (value) => Math.round(value * 10) / 10;

  /** The camera page in small: one outgoing track, sent to one viewer. */
  const page = async (mic, volumes = FULL) => {
    const sender = new RTCPeerConnection(); const viewer = new RTCPeerConnection();
    let offers = 0;
    sender.onicecandidate = (event) => viewer.addIceCandidate(event.candidate); viewer.onicecandidate = (event) => sender.addIceCandidate(event.candidate);
    const heard = new Promise((resolve) => { viewer.ontrack = (event) => resolve(event.track); });
    const rtp = sender.addTrack(mic.track, new MediaStream([mic.track]));
    sender.onnegotiationneeded = () => { offers += 1; };
    await sender.setLocalDescription(); await viewer.setRemoteDescription(sender.localDescription); await viewer.setLocalDescription(); await sender.setRemoteDescription(viewer.localDescription);
    const track = await heard;
    const player = new Audio(); player.srcObject = new MediaStream([track]); player.volume = 0.01; await player.play();
    await wait(600);
    offers = 0;
    const state = { active: [], interrupted: 0, swaps: 0, logs: [], outgoing: mic.track };
    const hooks = { microphone: () => mic.track, putOnAir: async (next) => { state.swaps += 1; state.outgoing = next ?? mic.track; await rtp.replaceTrack(state.outgoing); }, onActive: (ids) => { state.active = [...ids]; }, onInterrupted: () => { state.interrupted += 1; }, log: (event, data) => state.logs.push([event, data]) };
    const buffers = new Map();
    const mixer = new SoundboardMixer(hooks, buffers, volumes);
    return { mixer, buffers, state, track, offers: () => offers, connection: () => sender.connectionState, end: () => { mixer.close(); sender.close(); viewer.close(); } };
  };

  /** Each sound at full volume over a silent microphone, straight from the mixer. */
  const loudness = async (id, seconds) => {
    const mic = { track: microphone(0) }; const at = await page(mic);
    // As when the panel is opened: the sound is loaded before it is tapped.
    await loadSound(at.buffers, id);
    const starting = at.mixer.play(id);
    while (at.state.outgoing === mic.track) await wait(5);
    const tape = capture(at.state.outgoing.clone(), true);
    await starting;
    await wait(seconds * 1000);
    const samples = await tape.stop();
    let peak = 0; for (const value of samples) peak = Math.max(peak, Math.abs(value));
    const rate = tape.rate();
    let first = samples.findIndex((value) => Math.abs(value) > 0.003) / rate;
    if (id === 'praise-break') {
      const levels = []; for (let t = first + 0.1; t + 0.05 < samples.length / rate - 0.1; t += 0.05) levels.push(rms(samples, rate, t, t + 0.05));
      check('Praise Break repeats with no gap: quietest 50 ms over two joins', Math.min(...levels) > -42 && samples.length / rate > 20, { quietest: round(Math.min(...levels)), seconds: round(samples.length / rate) });
      const usual = []; const joins = [];
      for (let t = 1; t < 9; t += 0.05) usual.push(rms(samples, rate, first + t, first + t + 0.05));
      for (const join of [9.675, 19.35]) for (let t = join; t < join + 0.12; t += 0.05) joins.push(rms(samples, rate, first + t, first + t + 0.05));
      check('the join is as loud as the rest of the loop', Math.min(...joins) >= Math.min(...usual) - 1 && Math.max(...joins) <= Math.max(...usual) + 1.5, { joins: joins.map(round), usual: [round(Math.min(...usual)), round(Math.max(...usual))] });
      check('it is still playing after two joins', at.state.active.join() === id);
      at.mixer.stopAll(); await wait(400); const after = capture(at.state.outgoing.clone()); await wait(400); const rest = await after.stop();
      check('Stop All silences it', at.state.active.length === 0 && rms(rest, after.rate(), 0, 0.4) < -80, round(rms(rest, after.rate(), 0, 0.4)));
    } else check(`${id} plays once and ends by itself`, at.state.active.length === 0, at.state.active);
    if (id === 'praise-teaser') check('Praise Teaser starts without its silence', first < 0.35, round(first * 1000));
    check(`${id} never reaches full scale at full volume`, peak <= 0.971, Math.round(peak * 1000) / 1000);
    const sides = new Float32Array(samples.length * 2); let place = 0; for (let i = 0; i < tape.both.length; i += 2) for (let n = 0; n < tape.both[i].length; n += 1) { sides[place++] = tape.both[i][n]; sides[place++] = tape.both[i + 1][n]; }
    await send(id, sides); at.end();
  };

  /** What the viewer hears of the microphone while sounds come and go. */
  const voice = async () => {
    const mic = { track: microphone() }; const at = await page(mic); const { mixer, state } = at;
    const tape = capture(at.track);
    await wait(1000);
    await mixer.play('praise-teaser'); const engaged = tape.seconds(); await wait(700);
    await mixer.play('praise-break'); check('another music sound replaces the first', state.active.join() === 'praise-break'); await wait(150);
    check('during the change both are heard, briefly', playing(mixer.audio) === 2, playing(mixer.audio)); await wait(500); check('then only the new one', playing(mixer.audio) === 1, playing(mixer.audio));
    mixer.stopAll(); await wait(800);
    const before = tape.joined(); const rate = tape.rate();
    const plain = pitch(before, rate, 440, 0.2, 0.9); const mean = plain.reduce((a, b) => a + b, 0) / plain.length;
    const all = pitch(before, rate, 440, 0.2);
    check('the voice never drops out while the soundboard comes on, changes and stops', Math.min(...all) > mean - 10, { usual: round(mean), lowest: round(Math.min(...all)) });
    const later = pitch(before, rate, 440, engaged + 1.9); check('the voice is as loud through the mixer as without it', Math.abs(later.reduce((a, b) => a + b, 0) / later.length - mean) < 0.7, round(later.reduce((a, b) => a + b, 0) / later.length - mean));
    check('one swap, no new connection', state.swaps === 1 && at.offers() === 0 && at.connection() === 'connected', { swaps: state.swaps, offers: at.offers() });

    // Muted: the sound goes on, the voice does not.
    mic.track.enabled = false; await mixer.play('praise-break'); await wait(400); let from = tape.seconds(); await wait(700);
    let now = tape.joined(); check('a muted microphone does not silence a sound', rms(now, rate, from, from + 0.7) > -40, round(rms(now, rate, from, from + 0.7)));
    // The browser stops the mixer while muted.
    const audio = mixer.audio; const cut = performance.now(); await audio.suspend(); await wait(20);
    check('a stopped mixer puts the own microphone back on air', state.outgoing === mic.track && state.active.length === 0 && state.interrupted === 1, { ms: Math.round(performance.now() - cut), log: state.logs.at(-1) });
    check('still muted after that', mic.track.enabled === false);
    await wait(500); from = tape.seconds(); await wait(500); now = tape.joined(); check('and viewers hear nothing while muted', rms(now, rate, from, from + 0.5) < -60, round(rms(now, rate, from, from + 0.5)));
    mic.track.enabled = true; await wait(300);
    // Again, now while speaking.
    await mixer.play('praise-break'); check('it can be used again afterwards', state.outgoing !== mic.track && state.active.join() === 'praise-break'); await wait(600);
    from = tape.seconds(); await audio.suspend(); await wait(1500); now = tape.joined();
    const around = pitch(now, rate, 440, from - 0.2, from + 1.4); const lost = around.filter((level) => level < mean - 10).length * 40;
    check('an interruption costs the voice under a quarter of a second', lost < 250, { lostMs: lost });
    // Running in name only.
    await mixer.play('praise-break'); Object.defineProperty(audio, 'currentTime', { configurable: true, get: () => 5 }); await wait(4200);
    check('a mixer that stands still is noticed within four seconds', state.outgoing === mic.track && state.logs.at(-1)[1]?.reason === 'stalled', state.logs.at(-1)); delete audio.currentTime;
    // The mixer closes for good.
    await mixer.play('laughter'); await wait(100); await audio.close(); await wait(50); check('a mixer that fails for good also gives the microphone back', state.outgoing === mic.track, state.logs.at(-1));
    let refused = ''; await mixer.play('laughter').catch((error) => { refused = error.message || error.name; }); check('and then says so, leaving the microphone on air', refused && state.outgoing === mic.track, refused);
    at.end();
  };

  /** Every reaction over Praise Break, all at full volume, over a loud voice. */
  const layers = async () => {
    check('exactly the seven approved sounds', SOUNDS.map(({ name }) => name).join() === 'Praise Break,Praise Break Teaser,Applause,Ooooh,Ahhhh,Laughter,Gasp', SOUNDS.length);
    const mic = { track: microphone(0.5) }; const at = await page(mic); const { mixer, state } = at;
    await Promise.all(SOUNDS.map(({ id }) => loadSound(at.buffers, id)));
    await mixer.play('praise-break'); const music = mixer.voices.get('music').source; const tape = capture(state.outgoing.clone());
    let together = true;
    for (const id of REACTIONS) { await wait(500); await mixer.play(id); await wait(50); together &&= state.active.length === 2 && state.active.includes('praise-break') && state.active.includes(id); }
    check('each reaction plays over Praise Break and replaces the reaction before it', together, state.active);
    check('Praise Break is the same uninterrupted playback', mixer.voices.get('music').source === music);
    await wait(300); check('never more than two sounds at once', playing(mixer.audio) === 2, playing(mixer.audio));
    mixer.stop('gasp'); await wait(400); check('stopping a reaction leaves Praise Break on', state.active.join() === 'praise-break' && playing(mixer.audio) === 1);
    await mixer.play('laughter'); mixer.stop('praise-break'); await wait(400); check('stopping Praise Break leaves the reaction on', state.active.join() === 'laughter' && playing(mixer.audio) === 1);
    await mixer.play('praise-break'); mixer.stop('applause'); check('stopping a sound that is not playing changes nothing', state.active.length === 2);
    mixer.stopAll(); await wait(400); check('Stop All ends both', state.active.length === 0 && playing(mixer.audio) === 0);
    at.buffers.delete('gasp'); const late = mixer.play('gasp'); mixer.stopAll(); await late; check('Stop All also cancels a sound still loading', state.active.length === 0);
    const samples = await tape.stop(); let peak = 0; for (const value of samples) peak = Math.max(peak, Math.abs(value));
    check('voice, music and reaction together never clip', peak <= 0.971, Math.round(peak * 1000) / 1000);
    const levels = pitch(samples, tape.rate(), 440, 0.3); check('and the voice stays in all of it', Math.min(...levels) > -14, round(Math.min(...levels)));
    await mixer.play('praise-break'); await mixer.play('applause'); await mixer.audio.suspend(); await wait(50); check('an interruption ends both and gives the microphone back', state.active.length === 0 && state.outgoing === mic.track && state.interrupted === 1);
    at.end();
  };

  /** Another microphone (headset) while the soundboard is on. */
  const headset = async () => {
    const mic = { track: microphone() }; const at = await page(mic); await at.mixer.play('praise-break'); await wait(300);
    mic.track.stop(); mic.track = microphone(); const swapped = at.state.outgoing; await at.mixer.play('praise-break'); await wait(500);
    const tape = capture(at.track); await wait(900); const samples = await tape.stop(); const levels = pitch(samples, tape.rate(), 440, 0.3);
    check('a new microphone is taken up by the next sound, on the same track', at.state.outgoing === swapped && levels.reduce((a, b) => a + b, 0) / levels.length > -40, round(levels.reduce((a, b) => a + b, 0) / levels.length));
    at.end();
  };

  /** Used over and over, then left alone. */
  const wear = async () => {
    const mic = { track: microphone() }; const at = await page(mic); const contexts = made.contexts.length; let most = 0;
    for (let i = 0; i < 60; i += 1) { void at.mixer.play([REACTIONS[i % 5], 'praise-teaser', 'praise-break'][i % 3]).catch(() => undefined); most = Math.max(most, at.state.active.length); if (i % 7 === 0) at.mixer.stopAll(); await wait(25); }
    await wait(700); check('60 quick taps leave one music sound, at most one reaction, one swap and no new mixer', at.state.active.includes('praise-break') && at.state.active.length <= 2 && most <= 2 && playing(at.mixer.audio) <= 2 && at.state.swaps === 1 && made.contexts.length === contexts, { active: at.state.active, swaps: at.state.swaps, contexts: made.contexts.length - contexts });
    const { audio } = at.mixer; at.mixer.stopAll(); const mixed = at.state.outgoing; await wait(29_000); check('the mix stays on air between sounds', at.state.outgoing === mixed); check('all 60 have been let go', playing(audio) === 0, playing(audio));
    await wait(2_200); check('after half a minute the own microphone is back and the mixer rests', at.state.outgoing === mic.track && audio.state === 'suspended' && at.state.interrupted === 0, { state: audio.state, interrupted: at.state.interrupted });
    await at.mixer.play('applause'); check('and it wakes for the next sound', at.state.outgoing === mixed && at.state.active.join() === 'applause'); at.end(); await wait(200);
    check('closing ends the mix and its track, not the microphone', audio.state === 'closed' && mixed.readyState === 'ended' && mic.track.readyState === 'live');
  };

  /** A recording on this device goes through a swap in one file. */
  const recording = async () => {
    const mic = { track: microphone() }; const at = await page(mic); const sound = new RecordingAudio(mic.track, () => check('recording sound failed', false));
    const recorder = new MediaRecorder(new MediaStream([sound.track])); const parts = []; let stopped = false; recorder.ondataavailable = (event) => parts.push(event.data); recorder.onstop = () => { stopped = true; }; recorder.start(200);
    await wait(900); await at.mixer.play('praise-break'); sound.use(at.state.outgoing); await wait(500); await at.mixer.play('applause'); await wait(700); at.mixer.stopAll(); await at.mixer.leave(); sound.use(at.state.outgoing); await wait(900);
    check('the recorder never stopped', !stopped && recorder.state === 'recording'); recorder.stop(); await wait(200);
    const buffer = await lab.decodeAudioData(await new Blob(parts).arrayBuffer()); const samples = buffer.getChannelData(0); const levels = pitch(samples, buffer.sampleRate, 440, 0.2, buffer.duration - 0.2);
    check('one file holds the voice throughout, across both changes', buffer.duration > 2.6 && Math.min(...levels) > -36, { seconds: round(buffer.duration), lowest: round(Math.min(...levels)), lowestAt: round(0.2 + levels.indexOf(Math.min(...levels)) * 0.04) });
    const before = rms(samples, buffer.sampleRate, 0.2, 0.8); let loudest = before; for (let t = 0.8; t + 0.5 < buffer.duration; t += 0.1) loudest = Math.max(loudest, rms(samples, buffer.sampleRate, t, t + 0.5));
    check('and the sound', loudest > before + 1, [round(before), round(loudest)]);
    sound.close(); at.end();
  };

  const curve = ceilingCurve(); const middle = (curve.length - 1) / 2;
  check('the ceiling leaves normal levels exactly alone and stays below full scale', Math.abs(curve[middle + Math.round(middle * 0.3)] - Math.round(middle * 0.3) / middle * 2) < 1e-6 && Math.max(...curve) < 0.971, Math.max(...curve));
  check('damaged saved volumes fall back, and none is ever above full', readVolumes('nonsense').applause === 0.8 && readVolumes('null').applause === 0.8 && readVolumes('{"applause":9,"greetings":1}').applause === 1 && volumeGain(SOUNDS[0], 5) === volumeGain(SOUNDS[0], 1));
  await Promise.all([...REACTIONS.map((id) => loudness(id, 7)), loudness('praise-teaser', 20), loudness('praise-break', 21), recording(), headset(), wear()]);
  await layers();
  // On its own: this one times gaps in the voice.
  await voice();
  await wait(300);
  check('no mixer or recording sound is left running', made.contexts.every((audio) => audio.state === 'closed'), made.contexts.length);
  return results;
}

const samples = new Map();
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sir-soundboard-'));
let finish;
const finished = new Promise((resolve) => { finish = resolve; });
const server = http.createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  const reply = (type, body) => { response.setHeader('content-type', type); response.end(body); };
  if (request.method === 'POST') {
    const parts = [];
    request.on('data', (part) => parts.push(part));
    request.on('end', () => { const body = Buffer.concat(parts); if (url.pathname === '/samples') samples.set(url.searchParams.get('name'), body); else finish(JSON.parse(body)); response.end(); });
  } else if (url.pathname.startsWith('/m/')) {
    const file = path.join(camera, `${url.pathname.slice(3).replace(/\.ts$/, '')}.ts`);
    if (!file.startsWith(camera) || !fs.existsSync(file)) { response.statusCode = 404; response.end(); return; }
    reply('text/javascript', stripTypeScriptTypes(fs.readFileSync(file, 'utf8'), { mode: 'transform' }));
  } else if (url.pathname.startsWith('/api/owner/sounds/')) {
    const at = soundFiles.findIndex((file) => path.basename(file, '.mp3') === path.basename(url.pathname));
    reply('audio/mpeg', realSounds ? fs.readFileSync(soundFiles[at]) : tone(Object.values(lengths)[at]));
  } else reply('text/html', `<!doctype html><script type="module">
    let answer; try { answer = { results: await (${inPage})() }; } catch (error) { answer = { error: String(error?.stack ?? error) }; }
    await fetch('/done', { method: 'POST', body: JSON.stringify(answer) });</script>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const chrome = spawn(chromePath, ['--headless=new', '--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns', '--no-first-run', `--user-data-dir=${profile}`, `http://127.0.0.1:${server.address().port}/`], { stdio: 'ignore' });
const limit = setTimeout(() => finish({ error: 'No answer from the browser within 100 seconds.' }), 100_000);
const answer = await finished;
clearTimeout(limit);
const chromeGone = new Promise((resolve) => chrome.once('exit', resolve));
// On Windows a plain kill can leave Chrome's helpers running, and a stopped Chrome can take minutes to go: do not wait for it.
chrome.unref();
if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F'], { stdio: 'ignore' });
else chrome.kill();
await Promise.race([chromeGone, new Promise((resolve) => setTimeout(resolve, 3_000))]);
server.close();
try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Chrome still holds a file; it is in the temp folder. */ }

for (const { name, ok, got } of answer.results ?? []) check(name, ok, got);
if (answer.results) console.log(`Browser time: ${answer.results.at(-1).at} s`);
if (answer.error) check('the browser finished', false, answer.error);
const loud = realSounds ? [...samples].map(([name, body]) => {
  const run = spawnSync('ffmpeg', ['-hide_banner', '-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', '-', '-af', 'ebur128', '-f', 'null', '-'], { input: body, encoding: 'utf8' });
  return [name, Math.max(...[...(run.stderr ?? '').matchAll(/ M:\s*(-?[\d.]+)/g)].map((match) => Number(match[1])))];
}) : [];
if (loud.length && loud.every(([, value]) => Number.isFinite(value))) {
  const values = loud.map(([, value]) => value);
  check('at their loudest the seven sounds are within 3 LU', Math.max(...values) - Math.min(...values) <= 3, Object.fromEntries(loud));
} else console.log('SKIP  loudness: needs the real sound files and FFmpeg');
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exitCode = failures ? 1 : 0;
