/* Takes the location, and the camera details that can hold one, out of a photo or video before it is stored. Shared by the
   browser and the server. Nothing is decoded or compressed again: only the bytes that describe the file change, so the
   picture, sound, colours, rotation and length stay exactly as they were. */

/** Part of the original file, or bytes that take its place. */
type Part = { start: number; end: number } | Uint8Array<ArrayBuffer>;
/** `ahead` is how much to fetch at once from a slow source. */
export type MediaSource = { size: number; read: (start: number, end: number) => Promise<Uint8Array<ArrayBuffer>>; ahead?: number };
/** `parts` is null when there is nothing to remove. `location` tells whether a place was among it. */
type Plan = { parts: Part[] | null; location: boolean };

export class MediaPrivacyError extends Error {}
const UNREADABLE = 'That file could not be read. Try another one.';
const PLACE = /GPSL|GPSA|GPSD|:City|:State|:Country|:Location|Sublocation|Iptc4xmp|Landmark|geo:|LOCATION|ISO6709/i;

const text = (bytes: Uint8Array, start = 0, end = bytes.length) => new TextDecoder('latin1').decode(bytes.subarray(start, end));
const ascii = (value: string) => Uint8Array.from(value, letter => letter.charCodeAt(0));
const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const u32 = (bytes: Uint8Array, at: number) => viewOf(bytes).getUint32(at);
const same = (left: Uint8Array, right: Uint8Array) => left.length === right.length && left.every((byte, index) => byte === right[index]);
const blank = (bytes: Uint8Array) => bytes.every(byte => byte === 0);

/* Exif: only the rotation is kept. */

function readExif(tiff: Uint8Array) {
  try {
    const view = viewOf(tiff), little = view.getUint16(0) === 0x4949, first = view.getUint32(4, little), count = view.getUint16(first, little);
    let orientation = 1, location = false;
    for (let index = 0; index < count; index += 1) {
      const at = first + 2 + index * 12, tag = view.getUint16(at, little);
      if (tag === 0x0112) orientation = view.getUint16(at + 8, little);
      if (tag === 0x8825) location = true;
    }
    return { orientation: orientation >= 1 && orientation <= 8 ? orientation : 1, location };
  } catch { return { orientation: 1, location: false }; }
}
const rotationOnly = (orientation: number) => Uint8Array.of(0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0);

/* JPEG: every segment keeps its place and length, because a second picture in the file (the HDR layer) is found by position. */

function jpeg(source: Uint8Array): Plan {
  const bytes = source.slice();
  let at = 0, location = false, end = bytes.length;
  const wipe = (start: number, stop: number) => { bytes[start + 1] = 0xfe; bytes.fill(0, start + 4, stop); };
  while (at < bytes.length) {
    if (bytes[at] !== 0xff || bytes[at + 1] !== 0xd8) {
      // Between pictures only empty space may stay. Phones put a short video, with its own location, after a photo.
      let next = at;
      while (next < bytes.length && bytes[next] === 0) next += 1;
      if (next < bytes.length && bytes[next] === 0xff && bytes[next + 1] === 0xd8) { at = next; continue; }
      if (next < bytes.length) { if (PLACE.test(text(bytes, next)) || text(bytes, next).includes('\u00a9xyz')) location = true; end = at; }
      break;
    }
    at += 2;
    let open = true;
    while (open && at + 1 < bytes.length) {
      if (bytes[at] !== 0xff) { at += 1; continue; }
      const marker = bytes[at + 1];
      if (marker === 0xff) { at += 1; continue; }
      if (marker === 0xd9) { at += 2; open = false; continue; }
      if (marker === 0 || marker === 1 || (marker >= 0xd0 && marker <= 0xd8)) { at += 2; continue; }
      if (at + 4 > bytes.length) { at = bytes.length; break; }
      const stop = Math.min(bytes.length, at + 2 + (bytes[at + 2] << 8 | bytes[at + 3])), body = at + 4;
      if (marker === 0xe1) {
        const head = text(bytes, body, Math.min(stop, body + 40));
        if (head.startsWith('Exif\0')) {
          const { orientation, location: placed } = readExif(bytes.subarray(body + 6, stop));
          location ||= placed;
          if (orientation > 1) { bytes.fill(0, body + 6, stop); bytes.set(rotationOnly(orientation), body + 6); } else wipe(at, stop);
        } else {
          const words = text(bytes, body, stop), placed = PLACE.test(words);
          location ||= placed;
          // The HDR layer is described here. It stays unless the same block names a place.
          if (placed || head.startsWith('http://ns.adobe.com/xmp/ext') || !/hdrgm|HDRGainMap|hdr-gain-map/i.test(words)) wipe(at, stop);
        }
      } else if (marker === 0xe2) {
        if (!/^(ICC_PROFILE|MPF|urn:iso)/.test(text(bytes, body, Math.min(stop, body + 12)))) wipe(at, stop);
      } else if (marker === 0xfe || (marker >= 0xe3 && marker <= 0xef && marker !== 0xee)) {
        // Captions saved by editors name a place under numbers 90 to 101 of record 2.
        if (marker === 0xed && /\x1c\x02[\x5a-\x65]/.test(text(bytes, body, stop))) location = true;
        wipe(at, stop);
      }
      at = stop;
      if (marker === 0xda) while (at < bytes.length) {
        at = bytes.indexOf(0xff, at);
        if (at < 0) { at = bytes.length; break; }
        const next = bytes[at + 1];
        if (next === 0 || (next >= 0xd0 && next <= 0xd7)) at += 2; else if (next === 0xff) at += 1; else break;
      }
    }
  }
  return { parts: end === source.length && same(bytes, source) ? null : [bytes.subarray(0, end)], location };
}

/* PNG */

let crcTable: Uint32Array | null = null;
function crc32(bytes: Uint8Array) {
  crcTable ??= Uint32Array.from({ length: 256 }, (_, index) => { let value = index; for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ value >>> 1 : value >>> 1; return value; });
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ crc >>> 8;
  return (crc ^ 0xffffffff) >>> 0;
}
function pngExif(orientation: number) {
  const body = rotationOnly(orientation), chunk = new Uint8Array(body.length + 12), view = viewOf(chunk);
  view.setUint32(0, body.length); chunk.set(ascii('eXIf'), 4); chunk.set(body, 8); view.setUint32(8 + body.length, crc32(chunk.subarray(4, 8 + body.length)));
  return chunk;
}
function png(bytes: Uint8Array<ArrayBuffer>): Plan {
  const parts: Part[] = [bytes.subarray(0, 8)];
  let at = 8, location = false, changed = false;
  while (at + 12 <= bytes.length) {
    const size = u32(bytes, at), kind = text(bytes, at + 4, at + 8), stop = at + 12 + size;
    if (stop > bytes.length) break;
    const chunk = bytes.subarray(at, stop);
    at = stop;
    if (kind === 'eXIf') {
      const { orientation, location: placed } = readExif(chunk.subarray(8, 8 + size));
      location ||= placed;
      const kept = orientation > 1 ? pngExif(orientation) : null;
      if (kept) parts.push(kept);
      if (!kept || !same(kept, chunk)) changed = true;
    } else if (['tEXt', 'zTXt', 'iTXt', 'tIME', 'caBX'].includes(kind)) { location ||= PLACE.test(text(chunk)); changed = true; }
    else parts.push(chunk);
    if (kind === 'IEND') { if (at < bytes.length) changed = true; at = bytes.length; }
  }
  if (at < bytes.length) parts.push(bytes.subarray(at));
  return { parts: changed ? parts : null, location };
}

/* WebP */

function webp(source: Uint8Array): Plan {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let at = 12, location = false, changed = false, exif = false, header: Uint8Array | null = null;
  const limit = Math.min(source.length, 8 + viewOf(source).getUint32(4, true));
  if (limit < source.length) changed = true;
  while (at + 8 <= limit) {
    const kind = text(source, at, at + 4), size = viewOf(source).getUint32(at + 4, true), stop = Math.min(limit, at + 8 + size + (size & 1)), chunk = source.slice(at, stop);
    at = stop;
    if (kind === 'EXIF') {
      const skip = text(chunk, 8, 12) === 'Exif' ? 6 : 0, { orientation, location: placed } = readExif(chunk.subarray(8 + skip, 8 + size));
      location ||= placed;
      const body = rotationOnly(orientation), kept = new Uint8Array(8 + body.length);
      kept.set(ascii('EXIF')); viewOf(kept).setUint32(4, body.length, true); kept.set(body, 8);
      if (orientation > 1) { parts.push(kept); exif = true; }
      if (orientation === 1 || !same(kept, chunk)) changed = true;
    } else if (kind === 'XMP ') { location ||= PLACE.test(text(chunk)); changed = true; }
    else { if (kind === 'VP8X') header = chunk; parts.push(chunk); }
  }
  if (!changed) return { parts: null, location };
  if (header) header[8] = header[8] & ~0x0c | (exif ? 8 : 0);
  const top = source.slice(0, 12);
  viewOf(top).setUint32(4, 4 + parts.reduce((sum, part) => sum + part.length, 0), true);
  return { parts: [top, ...parts], location };
}

/* GIF: comments and editor notes go; the animation's own blocks stay. */

function gif(bytes: Uint8Array<ArrayBuffer>): Plan {
  const table = (flags: number) => flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0;
  const parts: Part[] = [];
  let at = 13 + table(bytes[10]), kept = 0, location = false, changed = false;
  const blocks = (from: number) => { let next = from; while (next < bytes.length && bytes[next]) next += bytes[next] + 1; return next + 1; };
  while (at < bytes.length) {
    const start = at;
    if (bytes[at] === 0x2c) at = blocks(at + 11 + table(bytes[at + 9]));
    else if (bytes[at] === 0x21) {
      at = blocks(at + 2);
      const label = bytes[start + 1], name = text(bytes, start + 3, start + 14);
      if (label === 0xfe || label === 0x01 || (label === 0xff && !/^(NETSCAPE2\.0|ANIMEXTS1\.0|ICCRGBG1012)/.test(name))) {
        location ||= PLACE.test(text(bytes, start, at));
        parts.push(bytes.subarray(kept, start)); kept = at; changed = true;
      }
    } else { if (bytes[at] === 0x3b && at + 1 < bytes.length) { parts.push(bytes.subarray(kept, at + 1)); kept = bytes.length; changed = true; } break; }
  }
  if (kept < bytes.length) parts.push(bytes.subarray(kept));
  return { parts: changed ? parts : null, location };
}

/* MP4, MOV and the photo formats built like them (HEIC, AVIF). Everything keeps its place and length, because the file finds its
   pictures and sound by position. Large files are read only where their boxes begin. */

type Box = { kind: string; start: number; body: number; end: number };
const VIDEO_BOXES = new Set(['ftyp', 'styp', 'moov', 'moof', 'mdat', 'mfra', 'sidx', 'ssix', 'pnot', 'pdin', 'prft', 'emsg']);
const FILLER = new Set(['free', 'skip', 'wide']);
const PLAYED_TRACKS = new Set(['vide', 'soun', 'auxv', 'tmcd', 'clcp', 'hint', 'pict']);
const NO_FRAGMENTS = 'This video could not be prepared. Save it again on your device, then upload the new copy.';

function boxesIn(bytes: Uint8Array, from: number, to: number) {
  const found: Box[] = [];
  for (let at = from; at + 8 <= to;) {
    let size = u32(bytes, at), body = at + 8;
    if (size === 1 && at + 16 <= to) { size = Number(viewOf(bytes).getBigUint64(at + 8)); body = at + 16; }
    if (size === 0) size = to - at;
    if (size < body - at || at + size > to) break;
    found.push({ kind: text(bytes, at + 4, at + 8), start: at, body, end: at + size });
    at += size;
  }
  return found;
}

/** Where a track's samples are in the file. */
function samplesOf(bytes: Uint8Array, table: Box) {
  const parts = new Map(boxesIn(bytes, table.body, table.end).map(box => [box.kind, box.body]));
  const sizes = parts.get('stsz'), chunks = parts.get('stco') ?? parts.get('co64'), map = parts.get('stsc'), wide = !parts.has('stco');
  if (sizes === undefined || chunks === undefined || map === undefined) throw new MediaPrivacyError(NO_FRAGMENTS);
  const view = viewOf(bytes), fixed = u32(bytes, sizes + 4), samples = u32(bytes, sizes + 8), entries = u32(bytes, map + 4), total = u32(bytes, chunks + 4);
  const ranges: Array<{ start: number; end: number }> = [];
  let sample = 0, entry = 0;
  for (let chunk = 0; chunk < total && sample < samples; chunk += 1) {
    while (entry + 1 < entries && u32(bytes, map + 8 + (entry + 1) * 12) <= chunk + 1) entry += 1;
    const start = wide ? Number(view.getBigUint64(chunks + 8 + chunk * 8)) : u32(bytes, chunks + 8 + chunk * 4);
    let end = start;
    for (let left = entries ? u32(bytes, map + 8 + entry * 12 + 4) : 0; left && sample < samples; left -= 1, sample += 1) end += fixed || u32(bytes, sizes + 12 + sample * 4);
    ranges.push({ start, end });
  }
  return ranges;
}

function cleanMovie(moov: Uint8Array, fragmented: boolean) {
  let location = false;
  const samples: Array<{ start: number; end: number }> = [], removed = new Set<number>(), kept: Box[] = [];
  const hide = (box: Box) => { moov.set(ascii('free'), box.start + 4); moov.fill(0, box.body, box.end); };
  const tidy = (box: Box) => {
    for (const child of boxesIn(moov, box.body, box.end)) if (['udta', 'meta', 'uuid', 'free', 'skip'].includes(child.kind)) {
      location ||= /\u00a9xyz|loci|ISO6709|location/i.test(text(moov, child.body, child.end));
      hide(child);
    }
  };
  const movie = boxesIn(moov, 0, moov.length)[0];
  if (!movie) throw new MediaPrivacyError(UNREADABLE);
  for (const track of boxesIn(moov, movie.body, movie.end)) {
    if (track.kind !== 'trak') continue;
    const inside = boxesIn(moov, track.body, track.end), media = inside.find(box => box.kind === 'mdia'), header = inside.find(box => box.kind === 'tkhd');
    const parts = media ? boxesIn(moov, media.body, media.end) : [], handler = parts.find(box => box.kind === 'hdlr');
    if (!handler || PLAYED_TRACKS.has(text(moov, handler.body + 8, handler.body + 12))) { tidy(track); if (media) tidy(media); kept.push(track); continue; }
    // A track that is neither picture nor sound: phones, action cameras and drones write the route here.
    if (fragmented) throw new MediaPrivacyError(NO_FRAGMENTS);
    location ||= /location|ISO6709|gpmd|camm|GPS|text|sbtl/i.test(text(moov, track.body, track.end));
    const info = parts.find(box => box.kind === 'minf'), table = info && boxesIn(moov, info.body, info.end).find(box => box.kind === 'stbl');
    if (table) samples.push(...samplesOf(moov, table));
    if (header) removed.add(u32(moov, header.body + (moov[header.body] === 1 ? 20 : 12)));
    hide(track);
  }
  // A picture track may point at one that is gone, such as its chapter names.
  for (const track of kept) for (const refs of boxesIn(moov, track.body, track.end)) if (refs.kind === 'tref') for (const ref of boxesIn(moov, refs.body, refs.end)) {
    for (let at = ref.body; at + 4 <= ref.end; at += 4) if (removed.has(u32(moov, at))) { hide(ref); break; }
  }
  tidy(movie);
  return { samples, location };
}

/** The camera details of a HEIC or AVIF photo, which its list of items points at. Rotation is kept elsewhere in the file. */
function detailsOfPhoto(meta: Uint8Array) {
  const view = viewOf(meta), top = boxesIn(meta, 0, meta.length)[0], inside = top ? boxesIn(meta, top.body + 4, top.end) : [];
  const names = inside.find(box => box.kind === 'iinf'), places = inside.find(box => box.kind === 'iloc'), data = inside.find(box => box.kind === 'idat');
  const wanted = new Set<number>(), ranges: Array<{ start: number; end: number; inside: boolean }> = [];
  if (!names || !places) return ranges;
  for (const item of boxesIn(meta, names.body + (meta[names.body] ? 8 : 6), names.end)) {
    const long = meta[item.body] === 3, at = item.body + 4;
    if (['Exif', 'mime', 'uri '].includes(text(meta, at + (long ? 6 : 4), at + (long ? 10 : 8)))) wanted.add(long ? view.getUint32(at) : view.getUint16(at));
  }
  let at = places.body + 4;
  const version = meta[places.body], sizes = view.getUint16(at), [offsetSize, lengthSize, baseSize, indexSize] = [sizes >> 12, sizes >> 8 & 15, sizes >> 4 & 15, version ? sizes & 15 : 0];
  const number = (size: number) => { const value = size === 8 ? Number(view.getBigUint64(at)) : size === 4 ? view.getUint32(at) : size === 2 ? view.getUint16(at) : 0; at += size; return value; };
  at += 2;
  for (let left = number(version === 2 ? 4 : 2); left; left -= 1) {
    const id = number(version === 2 ? 4 : 2), method = version ? number(2) & 15 : 0;
    at += 2;
    const base = number(baseSize);
    for (let extents = number(2); extents; extents -= 1) {
      number(indexSize);
      const start = base + number(offsetSize), length = number(lengthSize);
      if (wanted.has(id) && method < 2 && length) ranges.push(method === 1 && data ? { start: data.body + start, end: data.body + start + length, inside: true } : { start, end: start + length, inside: false });
    }
  }
  return ranges;
}

async function boxed(source: MediaSource): Promise<Plan> {
  const edits: Array<{ start: number; bytes: Uint8Array<ArrayBuffer> }> = [], top: Box[] = [];
  let location = false;
  for (let at = 0; at + 8 <= source.size;) {
    const head = await source.read(at, Math.min(source.size, at + 16));
    let size = u32(head, 0), body = at + 8;
    if (size === 1 && head.length === 16) { size = Number(viewOf(head).getBigUint64(8)); body = at + 16; }
    if (size === 0) size = source.size - at;
    if (size < body - at) break;
    top.push({ kind: text(head, 4, 8), start: at, body, end: Math.min(source.size, at + size) });
    at += size;
  }
  const photo = /heic|heix|hevc|heim|heis|mif1|msf1|avif|avis/.test(text(await source.read(0, Math.min(source.size, 64)))) && top.some(box => box.kind === 'meta');
  if (!photo && !top.some(box => box.kind === 'moov')) throw new MediaPrivacyError(UNREADABLE);
  const erase = async (start: number, end: number, looked: RegExp | null = null) => {
    for (let at = start; at < end; at += 4_194_304) {
      const bytes = await source.read(at, Math.min(end, at + 4_194_304));
      if (looked && looked.test(text(bytes))) location = true;
      if (!blank(bytes)) edits.push({ start: at, bytes: new Uint8Array(bytes.length) });
    }
  };
  const edited = (start: number, before: Uint8Array, after: Uint8Array<ArrayBuffer>) => { if (!same(before, after)) edits.push({ start, bytes: after }); };
  const place = /\u00a9xyz|loci|ISO6709|location|GPS/i;
  for (const box of top) {
    if (box.kind === 'moov') {
      const before = await source.read(box.start, box.end), after = before.slice(), movie = cleanMovie(after, top.some(other => other.kind === 'moof'));
      location ||= movie.location;
      edited(box.start, before, after);
      const ranges = movie.samples.filter(range => range.end > range.start && range.end <= source.size).sort((left, right) => left.start - right.start);
      for (const range of ranges) await erase(range.start, range.end);
    } else if (photo && box.kind === 'meta') {
      const before = await source.read(box.start, box.end), after = before.slice();
      for (const range of detailsOfPhoto(before)) {
        const empty = Uint8Array.of(0, 0, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0), length = range.end - range.start, clean = new Uint8Array(length);
        const old = range.inside ? before.slice(range.start, range.end) : await source.read(range.start, range.end);
        if (length >= empty.length) clean.set(empty);
        if (same(old, clean)) continue;
        const skip = old.length > 8 ? 4 + u32(old, 0) : 0;
        location ||= readExif(old.subarray(skip)).location || PLACE.test(text(old));
        if (range.inside) after.set(clean, range.start); else edits.push({ start: range.start, bytes: clean });
      }
      edited(box.start, before, after);
    } else if (!VIDEO_BOXES.has(box.kind)) {
      if (!FILLER.has(box.kind)) { const head = await source.read(box.start, box.body), free = head.slice(); free.set(ascii('free'), 4); edits.push({ start: box.start, bytes: free }); }
      await erase(box.body, box.end, place);
    }
  }
  return { parts: edits.length ? joined(source.size, edits) : null, location };
}

function joined(size: number, edits: Array<{ start: number; bytes: Uint8Array<ArrayBuffer> }>) {
  const parts: Part[] = [];
  let at = 0;
  for (const edit of edits.sort((left, right) => left.start - right.start)) {
    if (edit.start < at) throw new MediaPrivacyError(UNREADABLE);
    if (edit.start > at) parts.push({ start: at, end: edit.start });
    parts.push(edit.bytes);
    at = edit.start + edit.bytes.length;
  }
  if (at < size) parts.push({ start: at, end: size });
  return parts;
}

/* WebM and MKV: written notes and attached files become empty space of the same length. */

async function webm(source: MediaSource): Promise<Plan> {
  const edits: Array<{ start: number; bytes: Uint8Array<ArrayBuffer> }> = [];
  let location = false, at = 0, cache: Uint8Array = new Uint8Array(), cacheAt = 0;
  while (at + 2 < source.size) {
    if (at < cacheAt || at + 12 > cacheAt + cache.length) { cacheAt = at; cache = await source.read(at, Math.min(source.size, at + (source.ahead ?? 262_144))); }
    const head = cache.subarray(at - cacheAt), idLength = Math.clz32(head[0]) - 23, sizeLength = Math.clz32(head[idLength]) - 23;
    if (idLength > 4 || sizeLength > 8 || !head[0] || !head[idLength]) break;
    let id = 0, size = head[idLength] & (1 << 8 - sizeLength) - 1, unknown = size === (1 << 8 - sizeLength) - 1;
    for (let index = 0; index < idLength; index += 1) id = id * 256 + head[index];
    for (let index = 1; index < sizeLength; index += 1) { size = size * 256 + head[idLength + index]; unknown &&= head[idLength + index] === 255; }
    const body = at + idLength + sizeLength;
    // The segment holds everything else, and a live recording does not say how long its parts are: look inside those.
    if (id === 0x18538067 || unknown) { at = body; continue; }
    const end = Math.min(source.size, body + size);
    if (id === 0x1254c367 || id === 0x1941a469) {
      if (id === 0x1254c367 && PLACE.test(text(await source.read(body, end)))) location = true;
      const empty = new Uint8Array(end - at), rest = BigInt(empty.length - 9);
      if (empty.length < 9) break;
      empty[0] = 0xec; viewOf(empty).setBigUint64(1, rest); empty[1] = 1;
      edits.push({ start: at, bytes: empty });
    }
    at = body + size;
  }
  return { parts: edits.length ? joined(source.size, edits) : null, location };
}

async function plan(source: MediaSource): Promise<Plan> {
  const head = await source.read(0, Math.min(source.size, 16)), start = text(head), whole = () => source.read(0, source.size);
  if (head[0] === 0xff && head[1] === 0xd8) return jpeg(await whole());
  if (head[0] === 0x89 && start.slice(1, 4) === 'PNG') return png(await whole());
  if (start.startsWith('RIFF') && start.slice(8, 12) === 'WEBP') return webp(await whole());
  if (start.startsWith('GIF8')) return gif(await whole());
  if (u32Safe(head) === 0x1a45dfa3) return webm(source);
  if (/^(ftyp|moov|mdat|wide|free|skip|pnot)$/.test(start.slice(4, 8))) return boxed(source);
  throw new MediaPrivacyError(UNREADABLE);
}
const u32Safe = (bytes: Uint8Array) => bytes.length < 4 ? 0 : u32(bytes, 0);

/** The same photo or video without its location. The file itself when there was nothing to take out. */
export async function withoutLocation(file: Blob): Promise<Blob> {
  let parts: Part[] | null;
  try { ({ parts } = await plan({ size: file.size, read: async (start, end) => new Uint8Array(await file.slice(start, end).arrayBuffer()) })); }
  catch (cause) { throw cause instanceof MediaPrivacyError ? cause : new MediaPrivacyError(UNREADABLE); }
  return parts ? new Blob(parts.map(part => part instanceof Uint8Array ? part : file.slice(part.start, part.end)), { type: file.type }) : file;
}

/** Whether a file still says where it was made. For checking one that is already stored. */
export async function hasLocation(source: MediaSource) {
  return (await plan(source)).location;
}
