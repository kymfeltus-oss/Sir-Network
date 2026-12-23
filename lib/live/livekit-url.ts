/** LIVEKIT_URL as a wss:// address, whichever way it was copied (wss://, https:// or just the name). Null when unset or unusable. */
export function livekitUrl(): string | null {
  const value = process.env.LIVEKIT_URL?.trim();
  if (!value) return null;
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(value) ? value.replace(/^http/i, 'ws') : `wss://${value}`);
    return url.protocol === 'ws:' || url.protocol === 'wss:' ? `${url.protocol}//${url.host}` : null;
  } catch {
    return null;
  }
}
