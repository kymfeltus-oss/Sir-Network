const MEDIA_ID = /^[a-zA-Z0-9_-]{20,80}$/;

export function catalogMediaUrl(id: string) {
  if (!MEDIA_ID.test(id)) throw new Error('Invalid catalog media reference.');
  return `/api/live/catalog/media/${id}`;
}

export function catalogMediaIdFromUrl(value: unknown) {
  const match = typeof value === 'string' ? value.match(/^\/api\/live\/catalog\/media\/([a-zA-Z0-9_-]{20,80})$/) : null;
  return match?.[1] || '';
}

export function adminCatalogMediaUrl(value: string) {
  return value.replace(/^\/api\/live\/catalog\/media\//, '/api/admin/live-catalog/media/');
}
