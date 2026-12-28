'use client';

import { type CSSProperties, type RefObject, useEffect, useRef, useState } from 'react';
import { SocialIcon } from './SocialIcons';
import type { ProfileLook } from '@/lib/profile-look';
import css from './Feed.module.css';

export type FeedUser = { id: number; handle: string; name: string; avatar_url?: string };
export type FeedPerson = { id: number; handle: string; name: string; avatar?: string; following?: boolean; private?: boolean; follow_request_pending?: boolean; bio?: string; is_me?: boolean };
export type FeedProfile = FeedPerson & { website?: string; posts?: number; followers?: number; following_count?: number; likes?: number | null; look?: ProfileLook; can_view?: boolean; blocked?: boolean };
export type ProfileDraft = { name: string; bio: string; website: string; private: boolean };
export type SocialComment = { id: number; body: string; created?: number; author: { id?: number; handle: string; name: string; avatar?: string } };
export type FeedItem = {
  id: number; owner: number; owner_name?: string; owner_handle?: string; owner_avatar?: string; comment_items?: SocialComment[];
  title?: string; body?: string; extra?: Record<string, unknown>;
  social?: { format?: string; media?: string; media_ids?: string[]; options?: string[]; votes?: number[]; my_vote?: number | null };
  likes?: number; comments?: number; reposts?: number; liked?: boolean; saved?: boolean; reposted?: boolean; viewed?: boolean; created?: number; updated?: number;
  /** Sir William's welcome post (lib/welcome-post.ts), or, for himself while there is none, that this post can become it. */
  welcome?: { pinned: boolean; designation: string; portrait: string | null; signature: string | null }; welcome_offer?: boolean;
};
export type StoryGroup = { owner: number; handle: string; name: string; avatar: string; stories: FeedItem[]; unseen: boolean; latest: number };
/** 'replays' and 'picks' exist only on an executive profile. */
export type ProfileTab = 'posts' | 'reels' | 'saved' | 'replays' | 'picks';
export type ProfileHighlight = { id: number; title: string; items: FeedItem[] };
/** Someone whose content is on screen, as far as reporting and blocking them needs. */
/** What the three-dot menu offers: deleting one's own post, or reporting and blocking somebody else's. */
export type SafetyActions = { onDelete: (item: FeedItem) => void; onReport: (item: FeedItem) => void; onBlock: (person: { id: number; handle: string }) => void };
export type PostAction = (item: FeedItem, kind: 'like' | 'save' | 'repost', desired?: boolean) => void;

/** Sir William's account: the same handle lib/discover-poll.ts reads for Discover (that module is server-only). */
const FOUNDER_HANDLE = 'sirwilliamgmccrayiii';
export function isFounder(handle?: string) { return String(handle || '').replace(/^@/, '').toLowerCase() === FOUNDER_HANDLE; }

/** Static segments under /social (post, profile) are sent to account discovery instead of a broken profile URL. */
const RESERVED_SEGMENTS = new Set(['post', 'profile', 'dm']);
export function profileHref(handle: string) {
  const clean = String(handle || '').replace(/^@/, '');
  return !clean || RESERVED_SEGMENTS.has(clean.toLowerCase()) ? '/social?view=people' : `/social/${encodeURIComponent(clean)}`;
}
export function postHref(id: number) { return `/social/post/${id}`; }

export function mediaUrl(id: unknown) {
  const value = String(id || '').trim();
  if (value.startsWith('data:image/')) return value;
  if (/^https:\/\//i.test(value)) return value;
  if (value.startsWith('/api/social/media/')) return value;
  if (/^[a-zA-Z0-9_-]{20,80}$/.test(value)) return `/api/social/media/${encodeURIComponent(value)}`;
  return '';
}

/** Format and media ids of a post, wherever the payload carries them. */
export function postMedia(item: FeedItem) {
  const extra = item.extra || {};
  const single = item.social?.media || extra.media;
  return {
    format: String(item.social?.format || extra.format || 'text'),
    ids: item.social?.media_ids?.length ? item.social.media_ids : single ? [String(single)] : []
  };
}

export function relativeTime(seconds?: number) {
  if (!seconds) return '';
  const diff = Math.max(0, Date.now() / 1000 - seconds);
  if (diff < 60) return 'now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  if (diff < 7 * 86400) return `${Math.floor(diff / 86400)}d`;
  return new Date(seconds * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** The post timestamp in words ("2 hours ago"); CSS sets it in capitals. */
export function longTime(seconds?: number) {
  if (!seconds) return '';
  const diff = Math.max(0, Date.now() / 1000 - seconds);
  const ago = (value: number, unit: string) => `${value} ${unit}${value === 1 ? '' : 's'} ago`;
  if (diff < 60) return 'Just now';
  if (diff < 3600) return ago(Math.floor(diff / 60), 'minute');
  if (diff < 86400) return ago(Math.floor(diff / 3600), 'hour');
  if (diff < 7 * 86400) return ago(Math.floor(diff / 86400), 'day');
  const date = new Date(seconds * 1000);
  return date.toLocaleDateString(undefined, { month: 'long', day: 'numeric', ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
}

export function fullDate(seconds?: number) { return seconds ? new Date(seconds * 1000).toLocaleString() : ''; }

export function reducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function MediaFallback({ label = 'Media unavailable', className = '' }: { label?: string; className?: string }) {
  return <span className={`${css.mediaFallback} ${className}`} role="img" aria-label={label}>{label}</span>;
}

export function SafeImage({ src, alt, className, loading, draggable, onLoad }: { src: string; alt: string; className?: string; loading?: 'lazy' | 'eager'; draggable?: boolean; onLoad?: (image: HTMLImageElement) => void }) {
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    setFailed(false);
    // An image that finished before hydration never fires onLoad.
    if (ref.current?.complete && ref.current.naturalWidth) onLoad?.(ref.current);
  }, [src]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!src || failed) return <MediaFallback className={className} />;
  return <img ref={ref} className={className} src={src} alt={alt} loading={loading} draggable={draggable} onLoad={event => onLoad?.(event.currentTarget)} onError={() => setFailed(true)} />;
}

/** A Story carries no media type (its format is always "story"), so a file that is not an image is played as video. */
export function StoryMedia({ src, alt, still = false }: { src: string; alt: string; still?: boolean }) {
  const [mode, setMode] = useState<'image' | 'video' | 'failed'>('image');
  useEffect(() => setMode('image'), [src]);
  if (!src || mode === 'failed') return <MediaFallback />;
  if (mode === 'video') return <video src={src} aria-label={alt} muted playsInline loop preload="metadata" autoPlay={!still && !reducedMotion()} controls={!still && reducedMotion()} onError={() => setMode('failed')} />;
  return <img src={src} alt={alt} draggable={false} onError={() => setMode('video')} />;
}

export function Avatar({ src, name, size = 36 }: { src?: string; name?: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return <span className={css.avatar} style={{ '--size': `${size}px` } as CSSProperties}>
    {src && !failed ? <img src={src} alt="" width={size} height={size} decoding="async" onError={() => setFailed(true)} /> : <span aria-hidden="true">{(name || '?').slice(0, 1).toUpperCase()}</span>}
  </span>;
}

export function FounderBadge() {
  return <span className={css.founder}><SocialIcon name="crown" />Founder</span>;
}

/** Modal behaviour: page scroll lock, focus kept inside, Escape to close, focus handed back afterwards. */
/** Open dialogs, topmost last: only that one answers Escape and Tab. */
const openDialogs: object[] = [];

export function useDialog(dialog: RefObject<HTMLElement | null>, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const self = {};
    openDialogs.push(self);
    const opener = document.activeElement as HTMLElement | null;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = 'hidden';
    if (!dialog.current?.contains(document.activeElement)) dialog.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (openDialogs.at(-1) !== self || event.defaultPrevented) return;
      if (event.key === 'Escape') { event.preventDefault(); close.current(); return; }
      if (event.key !== 'Tab' || !dialog.current) return;
      const focusable = [...dialog.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), textarea, select, summary, a[href]')].filter(element => element.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const inside = dialog.current.contains(document.activeElement);
      if (event.shiftKey && (!inside || document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (!inside || document.activeElement === last)) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => { openDialogs.splice(openDialogs.indexOf(self), 1); root.style.overflow = overflow; window.removeEventListener('keydown', onKeyDown); opener?.focus?.({ preventScroll: true }); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}
