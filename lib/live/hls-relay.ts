import "server-only";

import { createHash } from "node:crypto";

/* The live's playlists, read from the video provider by the server and handed on with the provider's own playlist
   addresses taken out. That address is the same for every show, so whoever had it could watch any later one, whatever
   its level. Video pieces still come straight from the provider: only small text passes through here, and asking for it
   again every few seconds is what checks the viewer again. */

const MASTER_MS = 10_000;
const MEDIA_MS = 1_000;
const TIMEOUT_MS = 12_000;
const MAX_BYTES = 2_000_000;
const MAX_KEPT = 200;

type Playlist = { text: string; base: string; children: string[] };
const kept = new Map<string, { playlist: Promise<Playlist>; until: number }>();

/** Names a feed without giving its address away. A switch to the other feed changes it, so players start again. */
export const feedName = (url: string) => createHash("sha256").update(url).digest("hex").slice(0, 16);
export const relayUrl = (url: string) => `/api/stream/hls/${feedName(url)}/index.m3u8`;

const isMaster = (text: string) => /^#EXT-X-STREAM-INF:/m.test(text);
const uriAttribute = /URI="([^"]*)"/;

/** Every playlist a master names, in order. */
function childrenOf(text: string, base: string) {
  const children: string[] = [];
  let next = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^#EXT-X-(MEDIA|I-FRAME-STREAM-INF):/.test(line)) { const uri = line.match(uriAttribute)?.[1]; if (uri) children.push(new URL(uri, base).href); }
    else if (line.startsWith("#EXT-X-STREAM-INF:")) next = true;
    else if (next && line.trim() && !line.startsWith("#")) { children.push(new URL(line.trim(), base).href); next = false; }
  }
  return children;
}

async function download(url: string): Promise<Playlist> {
  const response = await fetch(url, { cache: "no-store", headers: { Accept: "application/vnd.apple.mpegurl, */*" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`The video provider answered ${response.status}.`);
  const text = await response.text();
  if (!text.startsWith("#EXTM3U") || text.length > MAX_BYTES) throw new Error("The video provider did not send a playlist.");
  const base = response.url || url;
  return { text, base, children: isMaster(text) ? childrenOf(text, base) : [] };
}

/** One read serves everyone who asks at the same moment. */
function read(url: string) {
  const known = kept.get(url);
  if (known && known.until > Date.now()) return known.playlist;
  const entry = { playlist: download(url), until: Infinity };
  kept.delete(url);
  if (kept.size >= MAX_KEPT) kept.delete(kept.keys().next().value as string);
  kept.set(url, entry);
  entry.playlist.then(
    (playlist) => { entry.until = Date.now() + (isMaster(playlist.text) ? MASTER_MS : MEDIA_MS); },
    () => { if (kept.get(url) === entry) kept.delete(url); },
  );
  return entry.playlist;
}

/** What the viewer's player gets: playlists by number, video pieces by their full address. */
function handOn({ text, base }: Playlist) {
  if (isMaster(text)) {
    let child = 0;
    let next = false;
    return text.split(/\r?\n/).flatMap((line) => {
      if (/^#EXT-X-(MEDIA|I-FRAME-STREAM-INF):/.test(line)) return [line.replace(uriAttribute, (whole, uri) => uri ? `URI="${child++}.m3u8"` : whole)];
      if (line.startsWith("#EXT-X-STREAM-INF:")) { next = true; return [line]; }
      if (!line.trim() || line.startsWith("#")) return line.startsWith("#EXT-X-CONTENT-STEERING:") ? [] : [line];
      if (!next) return [];
      next = false;
      return [`${child++}.m3u8`];
    }).join("\n");
  }
  return text.split(/\r?\n/).flatMap((line) => {
    // Names the other playlists.
    if (line.startsWith("#EXT-X-RENDITION-REPORT:")) return [];
    if (line.startsWith("#")) return [line.replace(uriAttribute, (_whole, uri) => `URI="${new URL(uri, base).href}"`)];
    return [line.trim() ? new URL(line.trim(), base).href : line];
  }).join("\n");
}

/** `file` is index.m3u8 or the number of a playlist in it. Null when there is no such playlist. */
export async function relayPlaylist(feedUrl: string, file: string, query: URLSearchParams) {
  const index = await read(feedUrl);
  if (file === "index.m3u8" && isMaster(index.text)) return handOn(index);
  const child = file === "index.m3u8" ? feedUrl : index.children[Number(file.match(/^(\d{1,3})\.m3u8$/)?.[1] ?? NaN)];
  if (!child) return null;
  // A low-latency player asks for the playlist to be held until its next part exists.
  const url = new URL(child);
  for (const [name, allowed] of [["_HLS_msn", /^\d{1,12}$/], ["_HLS_part", /^\d{1,6}$/], ["_HLS_skip", /^(YES|v2)$/]] as const) {
    const value = query.get(name);
    if (value && allowed.test(value)) url.searchParams.set(name, value);
  }
  const playlist = await read(url.href === new URL(child).href ? child : url.href);
  // A playlist of playlists one level down would hand out their addresses.
  if (file !== "index.m3u8" && isMaster(playlist.text)) return null;
  return handOn(playlist);
}
