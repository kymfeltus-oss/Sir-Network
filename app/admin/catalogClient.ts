import { adminCatalogMediaUrl } from '@/lib/live/catalog-media-url';

/** A row of GET /api/admin/live-catalog. */
export type CatalogVideo = {
  id: number;
  title: string;
  category: string;
  description: string;
  durationLabel: string;
  sourceType: 'mux' | 'youtube' | 'mp4' | 'hls';
  playbackUrl: string;
  muxPlaybackId: string;
  thumbnailUrl: string;
  status: 'active' | 'hidden';
  active: boolean;
  featured: boolean;
  archived: boolean;
  sortOrder: number;
  publishedAt: number;
  createdAt: number;
  updatedAt: number;
};

export type PreviewSource = { url: string; sourceType: CatalogVideo['sourceType']; title: string };

/** Admin API calls with the server's own reason on failure. */
export async function adminFetch<T>(url: string, fallback: string, init?: RequestInit) {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store', ...init });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { detail?: string; error?: string };
    throw new Error(body.detail || body.error || `${fallback} (${response.status}).`);
  }
  return response.json() as Promise<T>;
}

export function jsonRequest(method: 'POST' | 'PATCH', body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

export const errorText = (cause: unknown, fallback: string) => cause instanceof Error ? cause.message : fallback;

/** Admins can open media of hidden and archived videos, which the public media address refuses. */
export const previewOf = (video: CatalogVideo): PreviewSource => ({ url: adminCatalogMediaUrl(video.playbackUrl), sourceType: video.sourceType, title: video.title });

/** YYYY-MM-DD in local time, for a date field. */
export function dateInputValue(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function dateLabel(seconds: number) {
  return seconds ? new Date(seconds * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'No date';
}
