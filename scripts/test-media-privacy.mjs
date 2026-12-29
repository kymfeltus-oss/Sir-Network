/* Photos and videos lose their location when uploaded, and nothing else. Run it with `npm run test:media-privacy`.
   Needs ffmpeg on this computer: it makes the videos, and proves that picture and sound are the same afterwards. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { registerHooks } from 'node:module';
import { cleanUp, load, rows, run, token } from './lib/direct.mjs';

// The file store is a stand-in: nothing leaves this computer.
globalThis.stored = Buffer.alloc(0);
const store = "export const del=async()=>{};export const head=async()=>({size:globalThis.stored.length});export const issueSignedToken=async()=>'t';export const presignUrl=async()=>({presignedUrl:'https://files.test/x'});";
registerHooks({ resolve: (name, context, next) => name === '@vercel/blob' ? { url: `data:text/javascript,${encodeURIComponent(store)}`, shortCircuit: true } : next(name, context) });
process.env.BLOB_READ_WRITE_TOKEN = 'stand-in';
globalThis.fetch = async (_url, { headers }) => { const [, from, to] = /bytes=(\d+)-(\d+)/.exec(headers.Range); return new Response(globalThis.stored.subarray(Number(from), Number(to) + 1), { status: 206 }); };

const { hasLocation, withoutLocation } = await load('lib/media-privacy.ts');
const { cleanUpload } = await load('lib/media-privacy-server.ts');
const { ensureDatabaseSchema } = await load('lib/db.ts');
const { createMedia } = await load('lib/social.ts');
const { issueRefreshSession, listIdentitySessions } = await load('lib/session-security.ts');
let failures = 0, passed = 0;
const check = (name, ok, got = '') => { if (ok) passed += 1; else { failures += 1; console.log(`FAIL  ${name}  ${typeof got === 'string' ? got : JSON.stringify(got)}`); } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sir-media-'));
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd: dir, maxBuffer: 1e9 });
const source = bytes => ({ size: bytes.length, read: async (start, end) => new Uint8Array(bytes.subarray(start, end)) });
const clean = async (bytes, type) => Buffer.from(await (await withoutLocation(new Blob([bytes], { type }))).arrayBuffer());
const LAT = '37.7749', PLACES = [Buffer.from(LAT), Buffer.from('ISO6709'), Buffer.from('\u00a9xyz', 'latin1'), Buffer.from('San Francisco')];
const names = bytes => PLACES.filter(place => bytes.includes(place)).map(String);
const box = (kind, ...parts) => { const body = Buffer.concat(parts), head = Buffer.alloc(8); head.writeUInt32BE(body.length + 8); head.write(kind, 4, 'latin1'); return Buffer.concat([head, body]); };
const gps = { IFD0: { Make: 'Apple', Orientation: '6' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '37/1 46/1 29/1', GPSLongitudeRef: 'W', GPSLongitude: '122/1 25/1 9/1' } };
const xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" photoshop:City="San Francisco"/></rdf:RDF></x:xmpmeta>';
const noise = sharp({ create: { width: 320, height: 200, channels: 3, background: '#884422', noise: { type: 'gaussian', mean: 128, sigma: 40 } } });
const pixels = await noise.png().toBuffer();

try {
  // Photos
  for (const [format, type] of [['jpeg', 'image/jpeg'], ['png', 'image/png'], ['webp', 'image/webp'], ['avif', 'image/avif']]) {
    const made = await sharp(pixels).withMetadata({ orientation: 6 }).withExifMerge(gps).withXmp(xmp).withIccProfile('p3').toFormat(format).toBuffer();
    check(`${format}: the sample has a location`, await hasLocation(source(made)), 'none');
    const done = await clean(made, type), before = await sharp(made).metadata(), after = await sharp(done).metadata();
    check(`${format}: no location left`, !await hasLocation(source(done)) && !names(done).length && !done.includes('Apple'), names(done));
    check(`${format}: same pixels`, (await sharp(made).raw().toBuffer()).equals(await sharp(done).raw().toBuffer()));
    check(`${format}: same rotation`, format === 'avif' || (before.orientation === 6 && after.orientation === 6), [before.orientation, after.orientation]);
    check(`${format}: turned the same way`, (await sharp(made).rotate().raw().toBuffer()).equals(await sharp(done).rotate().raw().toBuffer()));
    check(`${format}: same colour profile`, Boolean(before.icc) && before.icc.equals(after.icc));
    check(`${format}: cleaning twice changes nothing`, (await clean(done, type)).equals(done));
  }
  const plain = await sharp(pixels).jpeg().toBuffer(), located = await sharp(pixels).withExif(gps).jpeg().toBuffer();
  check('a photo without details is not touched', (await clean(plain, 'image/jpeg')).equals(plain));
  const layered = Buffer.concat([located, located]), layeredDone = await clean(layered, 'image/jpeg');
  check('a photo with an HDR layer keeps both pictures in place', layeredDone.length === layered.length && !await hasLocation(source(layeredDone)));
  const motion = await clean(Buffer.concat([located, box('ftyp', Buffer.from('isom')), box('moov', box('udta', box('\u00a9xyz', Buffer.from(LAT))))]), 'image/jpeg');
  check('a moving photo loses the video hidden after it', motion.length === located.length && !names(motion).length);
  const progressive = await sharp(pixels).withExif(gps).jpeg({ progressive: true }).toBuffer(), progressiveDone = await clean(progressive, 'image/jpeg');
  check('a progressive photo is the same picture', !await hasLocation(source(progressiveDone)) && (await sharp(progressive).raw().toBuffer()).equals(await sharp(progressiveDone).raw().toBuffer()));
  const animation = await sharp(await sharp({ create: { width: 20, height: 60, channels: 3, background: '#123456', noise: { type: 'gaussian', mean: 90, sigma: 50 } } }).png().toBuffer(), { pageHeight: 20 }).gif({ loop: 0, delay: [100, 200, 300] }).toBuffer();
  const comment = Buffer.concat([Buffer.from([0x21, 0xfe, 13]), Buffer.from('San Francisco'), Buffer.from([0])]), noted = Buffer.concat([animation.subarray(0, -1), comment, animation.subarray(-1)]);
  check('a GIF loses its comment and nothing else', (await clean(noted, 'image/gif')).equals(animation));

  // Videos
  fs.writeFileSync(path.join(dir, 'route.srt'), `1\n00:00:00,000 --> 00:00:01,000\nGPS(${LAT},-122.4194)\n\n2\n00:00:01,000 --> 00:00:02,000\nGPS(${LAT},-122.4200)\n`);
  const input = ['-f', 'lavfi', '-i', 'testsrc2=s=320x240:d=2:r=30', '-f', 'lavfi', '-i', 'sine=d=2'], codec = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest'];
  const place = ['-metadata', `location=+${LAT}-122.4194/`, '-metadata', `com.apple.quicktime.location.ISO6709=+${LAT}-122.4194+010/`];
  ffmpeg(...input, ...codec, 'upright.mp4');
  ffmpeg('-display_rotation', '90', '-i', 'upright.mp4', '-c', 'copy', 'base.mp4');
  ffmpeg('-i', 'base.mp4', '-c', 'copy', ...place, '-f', 'mov', 'phone.mp4');
  ffmpeg('-i', 'base.mp4', '-c', 'copy', ...place, '-movflags', 'use_metadata_tags', 'iphone.mov');
  ffmpeg('-i', 'base.mp4', '-c', 'copy', ...place, '-movflags', '+faststart', '-f', 'mov', 'faststart.mp4');
  ffmpeg('-i', 'base.mp4', '-i', 'route.srt', '-map', '0', '-map', '1', '-c', 'copy', '-c:s', 'mov_text', ...place, 'drone.mp4');
  ffmpeg('-i', 'base.mp4', '-c', 'copy', ...place, '-movflags', 'frag_keyframe+empty_moov', '-f', 'mov', 'pieces.mp4');
  ffmpeg('-i', 'upright.mp4', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-c:a', 'libopus', '-metadata', `LOCATION=+${LAT}-122.4194/`, 'notes.webm');
  ffmpeg('-i', 'notes.webm', '-c', 'copy', '-metadata', `LOCATION=+${LAT}-122.4194/`, '-live', '1', '-f', 'webm', 'live.webm');
  const probe = name => { const { streams, format } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', name], { cwd: dir })); return { rotation: streams[0].side_data_list?.[0]?.rotation, streams: streams.filter(stream => ['video', 'audio'].includes(stream.codec_type)).map(stream => [stream.codec_name, stream.width, stream.height, stream.nb_frames, stream.color_space, stream.duration]), duration: format.duration }; };
  const played = name => ffmpeg('-i', name, '-map', '0:v', '-map', '0:a', '-f', 'streamhash', '-hash', 'sha256', '-').toString();
  for (const name of ['phone.mp4', 'iphone.mov', 'faststart.mp4', 'drone.mp4', 'pieces.mp4', 'notes.webm', 'live.webm']) {
    const made = fs.readFileSync(path.join(dir, name)), type = name.endsWith('mov') ? 'video/quicktime' : name.endsWith('webm') ? 'video/webm' : 'video/mp4';
    check(`${name}: the sample has a location`, names(made).length > 0 && (name === 'live.webm' || await hasLocation(source(made))), names(made));
    const done = await clean(made, type), copy = `clean-${name}`;
    fs.writeFileSync(path.join(dir, copy), done);
    check(`${name}: no location left`, !await hasLocation(source(done)) && !names(done).length, names(done));
    check(`${name}: same picture and sound`, played(name) === played(copy));
    check(`${name}: same size, rotation and length`, done.length === made.length && JSON.stringify(probe(name)) === JSON.stringify(probe(copy)), [probe(name), probe(copy)]);
    check(`${name}: cleaning twice changes nothing`, (await clean(done, type)).equals(done));
  }
  check('the rotated sample is really rotated', Math.abs(probe('clean-iphone.mov').rotation) === 90, probe('clean-iphone.mov'));

  // The largest video allowed is read in pieces, not loaded whole.
  let most = 0, total = 0;
  const huge = 240 * 1024 * 1024, moov = box('moov', box('udta', box('\u00a9xyz', Buffer.from(LAT)))), head = Buffer.alloc(8);
  head.writeUInt32BE(huge); head.write('mdat', 4);
  const start = Buffer.concat([box('ftyp', Buffer.from('isom0000')), head]), tail = start.length + huge - 8;
  check('a 240 MB video is checked without loading it', await hasLocation({ size: tail + moov.length, read: async (from, to) => { most = Math.max(most, to - from); total += to - from; const out = new Uint8Array(to - from); for (const [bytes, at] of [[start, 0], [moov, tail]]) for (let index = 0; index < bytes.length; index += 1) if (at + index >= from && at + index < to) out[at + index - from] = bytes[index]; return out; } }) && total < 1000, [most, total]);
  check('something that is not a photo or video is refused', await clean(Buffer.from('not a picture at all'), 'image/jpeg').then(() => false, error => /could not be read/.test(error.message)));

  // Stored through the server
  await ensureDatabaseSchema();
  const handle = `m${token().replace(/\W/g, '').slice(0, 8).toLowerCase()}`;
  const [{ id }] = await rows("INSERT INTO users(email,handle,name,password,created,birth_year) VALUES(?,?,'M','x',1,1990) RETURNING id", `${handle}@example.test`, handle);
  const media = await createMedia({ id: Number(id) }, new File([located], 'a.jpg', { type: 'image/jpeg' }));
  const [stored] = await rows('SELECT data,bytes FROM social_media WHERE id=?', media.id);
  check('a photo sent through the server is stored without a location', !await hasLocation(source(Buffer.from(stored.data))) && Number(stored.bytes) === stored.data.length);
  const { reserveUpload, ownsStoredMedia } = await load('lib/social-storage.ts'), { submitContact, reserveAttachment } = await load('lib/contact.ts');
  const movie = fs.readFileSync(path.join(dir, 'iphone.mov')), answer = async work => { try { return await work; } catch (error) { return error.status || String(error); } };
  for (const [what, type, raw] of [['photo', 'image/jpeg', located], ['video', 'video/quicktime', movie]]) {
    const booked = await reserveUpload(Number(id), type, raw.length), attached = await reserveAttachment(type, raw.length);
    const message = { kind: 'contact', headline: 'H', details: 'D', name: 'N', email: 'n@example.test', file: attached.id };
    globalThis.stored = raw;
    check(`a stored ${what} with a location cannot be posted or sent to support`, await answer(ownsStoredMedia(booked.id, Number(id))) === 409 && await answer(submitContact(message, null)) === 409);
    globalThis.stored = await clean(raw, type);
    check(`a cleaned ${what} can`, await answer(ownsStoredMedia(booked.id, Number(id))) === true && await answer(submitContact(message, null)) === undefined);
  }
  check('an MP3 is stored as it is', (await cleanUpload(new Blob(['ID3 sound'], { type: 'audio/mpeg' }))).toString() === 'ID3 sound');

  // Signing in: no device fingerprint, and the list of devices still says which is which.
  const signIn = new Request('http://localhost/', { headers: { 'user-agent': 'Mozilla/5.0 (iPhone)', 'accept-language': 'en', 'x-forwarded-for': '203.0.113.9', 'x-vercel-ip-city': 'Detroit' } });
  const { sessionId } = await issueRefreshSession(Number(id), signIn);
  const [session] = await rows('SELECT * FROM identity_sessions WHERE session_id=?', sessionId);
  check('a new session has no fingerprint', session.device_fingerprint === '', session.device_fingerprint);
  check('a new session keeps its security record', session.device_name === 'Apple mobile device' && session.ip_address === '203.0.113.9' && session.location_label === 'Detroit' && session.refresh_token_hash.length > 20 && !session.is_revoked);
  check('the device list still works', (await listIdentitySessions(session.user_id)).length === 1);
  await run('UPDATE identity_sessions SET device_fingerprint=? WHERE session_id=?', createHash('sha256').update('x').digest('hex'), sessionId);
} catch (error) { failures += 1; console.log('FAIL  stopped:', error); }
finally { fs.rmSync(dir, { recursive: true, force: true }); cleanUp(); }
console.log(failures ? `${failures} failed, ${passed} passed` : `Media privacy tests passed: ${passed}`);
process.exit(failures ? 1 : 0);
