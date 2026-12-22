'use client';

import { type CSSProperties, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Bookmark, ChevronLeft, ChevronRight, Film, Heart, ImagePlus, LayoutGrid, MessageCircle, MoreHorizontal, Plus, Send, Settings, X } from 'lucide-react';
import CommunityPoll, { CommunityPollPrompt, communityPollCopy } from './CommunityPoll';
import { impressionRef } from '@/lib/live/track-views';
import css from './Feed.module.css';

export type FeedUser = { id: number; handle: string; name: string; avatar_url?: string };
export type FeedPerson = { id: number; handle: string; name: string; avatar?: string; following?: boolean; private?: boolean; follow_request_pending?: boolean; bio?: string; is_me?: boolean };
export type FeedProfile = FeedPerson & { website?: string; posts?: number; followers?: number; following_count?: number };
export type ProfileDraft = { name: string; bio: string; website: string; private: boolean };
export type FeedItem = {
  id: number; owner: number; owner_name?: string; owner_handle?: string; owner_avatar?: string; comment_items?: Comment[];
  title?: string; body?: string; extra?: Record<string, unknown>;
  social?: { format?: string; media?: string; media_ids?: string[]; options?: string[]; votes?: number[]; my_vote?: number | null };
  likes?: number; comments?: number; reposts?: number; liked?: boolean; saved?: boolean; reposted?: boolean; viewed?: boolean; created?: number;
};
export type StoryGroup = { owner: number; handle: string; name: string; avatar: string; stories: FeedItem[]; unseen: boolean; latest: number };
export type ProfileTab = 'posts' | 'reels' | 'saved';
export type ProfileHighlight = { id: number; title: string; items: FeedItem[] };
type Comment = { id: number; body: string; author: { handle: string; name: string; avatar?: string } };

/** Static segments under /social (post, profile) are sent to account discovery instead of a broken profile URL. */
const RESERVED_SEGMENTS = new Set(['post', 'profile']);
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

export function relativeTime(seconds?: number) {
  if (!seconds) return '';
  const diff = Math.max(0, Date.now() / 1000 - seconds);
  if (diff < 60) return 'now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  if (diff < 7 * 86400) return `${Math.floor(diff / 86400)}d`;
  return new Date(seconds * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function fullDate(seconds?: number) { return seconds ? new Date(seconds * 1000).toLocaleString() : ''; }

function reducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function MediaFallback({ label = 'Media unavailable', className = '' }: { label?: string; className?: string }) {
  return <span className={`${css.mediaFallback} ${className}`} role="img" aria-label={label}>{label}</span>;
}

function SafeImage({ src, alt, className, loading, draggable }: { src: string; alt: string; className?: string; loading?: 'lazy' | 'eager'; draggable?: boolean }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) return <MediaFallback label="Media unavailable" className={className} />;
  return <img className={className} src={src} alt={alt} loading={loading} draggable={draggable} onError={() => setFailed(true)} />;
}

function SafeVideo({ src, alt, className, muted = false, controls = false, autoPlay = false, playsInline = true, preload = 'metadata', loop = false }: { src: string; alt: string; className?: string; muted?: boolean; controls?: boolean; autoPlay?: boolean; playsInline?: boolean; preload?: 'none' | 'metadata' | 'auto'; loop?: boolean }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) return <MediaFallback label="Media unavailable" className={className} />;
  return <video className={className} src={src} muted={muted} controls={controls} autoPlay={autoPlay} playsInline={playsInline} preload={preload} loop={loop} aria-label={alt} onError={() => setFailed(true)} />;
}

function SafeAudio({ src, className }: { src: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) return <MediaFallback label="Audio unavailable" className={className} />;
  return <audio className={className} src={src} controls preload="metadata" onError={() => setFailed(true)} />;
}

export function Avatar({ src, name, size = 36 }: { src?: string; name?: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return <span className={css.avatar} style={{ '--size': `${size}px` } as CSSProperties}>
    {src && !failed ? <img src={src} alt="" width={size} height={size} decoding="async" onError={() => setFailed(true)} /> : <span aria-hidden="true">{(name || '?').slice(0, 1).toUpperCase()}</span>}
  </span>;
}

export function ProfileHeader({ account, own, editing, draft, tab, busy, highlights, hasStory, onStory, onEdit, onSettings, onSave, onCancel, onNewPost, onFollow, onMessage, onTabChange, onHighlightOpen, onFieldChange }: {
  account: FeedProfile;
  own: boolean;
  editing: boolean;
  draft: ProfileDraft;
  tab: ProfileTab;
  busy: boolean;
  highlights: ProfileHighlight[];
  hasStory: boolean;
  onStory: () => void;
  onEdit: () => void;
  onSettings: () => void;
  onSave: (event: FormEvent<HTMLFormElement>) => void | Promise<void>;
  onCancel: () => void;
  onNewPost: () => void;
  onFollow: () => void;
  onMessage: () => void;
  onTabChange: (tab: ProfileTab) => void;
  onHighlightOpen: (highlight: ProfileHighlight) => void;
  onFieldChange: (field: keyof ProfileDraft, value: string | boolean) => void;
}) {
  const followLabel = account.following ? 'Following' : account.follow_request_pending ? 'Requested' : account.private ? 'Request to follow' : 'Follow';
  return <>
    <header className={css.profileHeader}>
      <button type="button" className={css.profileAvatarButton} onClick={onStory} disabled={!hasStory} aria-label={hasStory ? `View @${account.handle}'s story` : `@${account.handle}'s profile photo`}>
        <span className={`${css.profileAvatarRing} ${hasStory ? css.profileAvatarActive : ''}`}><Avatar src={account.avatar} name={account.name || account.handle} size={150} /></span>
      </button>
      <div className={css.profileDetails}>
        <div className={css.profileTop}>
          <div className={css.profileIdentity}>
            <h1 className={css.profileName}>@{account.handle}</h1>
          </div>
          <div className={css.profileActions}>
            {own ? <>
              <button type="button" className={`${css.profileButton} ${css.profileButtonGhost}`} onClick={onEdit} aria-expanded={editing}>Edit profile</button>
              <button type="button" className={`${css.profileButton} ${css.profileButtonLime}`} onClick={onNewPost}><Plus aria-hidden="true" /> New post</button>
              <button type="button" className={css.profileIconButton} onClick={onSettings} aria-label="Profile settings"><Settings aria-hidden="true" /></button>
            </> : <>
              <button type="button" className={`${css.profileButton} ${account.following || account.follow_request_pending ? css.profileButtonGhost : css.profileButtonLime}`} onClick={onFollow} aria-pressed={Boolean(account.following || account.follow_request_pending)}>{followLabel}</button>
              <button type="button" className={`${css.profileButton} ${css.profileButtonGhost}`} onClick={onMessage}><MessageCircle aria-hidden="true" /> Message</button>
              <details className={css.profileMore}>
                <summary className={css.profileIconButton} aria-label="More profile options"><MoreHorizontal aria-hidden="true" /></summary>
                <div className={css.moreMenu}><button type="button">Report profile</button></div>
              </details>
            </>}
          </div>
        </div>
        <div className={css.profileStats}>
          <span><strong>{Number(account.posts || 0)}</strong> posts</span>
          <span><strong>{Number(account.followers || 0)}</strong> followers</span>
          <span><strong>{Number(account.following_count || 0)}</strong> following</span>
        </div>
        <div className={css.profileIdentity}><strong>{account.name}</strong></div>
        {account.bio ? <p className={css.profileBio}>{account.bio}</p> : <p className={css.profileBioMuted}>No bio yet.</p>}
        {account.website ? <a className={css.profileWebsite} href={account.website} target="_blank" rel="noreferrer">{account.website.replace(/^https?:\/\//, '')}</a> : null}
      </div>
    </header>
    {editing && own ? <form className={css.profileEditForm} onSubmit={onSave}>
      <div className={css.profileEditFields}>
        <label>Name<input value={draft.name} onChange={event => onFieldChange('name', event.target.value)} maxLength={80} /></label>
        <label>Bio<textarea value={draft.bio} onChange={event => onFieldChange('bio', event.target.value)} maxLength={500} /></label>
        <label>Website<input value={draft.website} onChange={event => onFieldChange('website', event.target.value)} inputMode="url" maxLength={500} /></label>
        <label className={css.profileCheck}><input type="checkbox" checked={draft.private} onChange={event => onFieldChange('private', event.target.checked)} /> Private account</label>
      </div>
      <div className={css.profileEditActions}>
        <button type="submit" className={`${css.profileButton} ${css.profileButtonLime}`} disabled={busy}>Save profile</button>
        <button type="button" className={`${css.profileButton} ${css.profileButtonGhost}`} onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form> : null}
    {highlights.length ? <nav className={css.profileHighlights} aria-label="Story highlights">
      {highlights.map(highlight => {
        const first = highlight.items[0];
        const media = first?.social?.media_ids?.[0] || first?.social?.media || first?.extra?.media;
        return <button key={highlight.id} type="button" className={css.profileHighlight} onClick={() => onHighlightOpen(highlight)}>
          <span className={css.profileHighlightCircle}>{media ? <SafeImage src={mediaUrl(media)} alt="" /> : <span>{highlight.title.slice(0, 1).toUpperCase()}</span>}</span>
          <span>{highlight.title}</span>
        </button>;
      })}
    </nav> : null}
    <nav className={css.profileTabs} aria-label="Profile post view">
      <button type="button" className={`${css.profileTab} ${tab === 'posts' ? css.profileTabActive : ''}`} onClick={() => onTabChange('posts')} aria-pressed={tab === 'posts'}><LayoutGrid aria-hidden="true" /> POSTS</button>
      <button type="button" className={`${css.profileTab} ${tab === 'reels' ? css.profileTabActive : ''}`} onClick={() => onTabChange('reels')} aria-pressed={tab === 'reels'}><Film aria-hidden="true" /> REELS</button>
      {own ? <button type="button" className={`${css.profileTab} ${tab === 'saved' ? css.profileTabActive : ''}`} onClick={() => onTabChange('saved')} aria-pressed={tab === 'saved'}><Bookmark aria-hidden="true" /> SAVED</button> : null}
    </nav>
  </>;
}

function profileGridMedia(item: FeedItem) {
  const extra = item.extra || {};
  const format = String(item.social?.format || extra.format || 'text');
  const mediaIds = item.social?.media_ids?.length ? item.social.media_ids : (item.social?.media || extra.media ? [String(item.social?.media || extra.media)] : []);
  const text = String(item.title || item.body || 'Post');
  const isVideo = Boolean(mediaIds[0] && ['video', 'reel'].includes(format));
  return <>
    {mediaIds[0] && isVideo ? <SafeVideo src={mediaUrl(mediaIds[0])} alt={text} muted playsInline preload="metadata" /> : mediaIds[0] ? <SafeImage src={mediaUrl(mediaIds[0])} alt={text} loading="lazy" /> : <span className={`${css.profileGridText} ${format === 'poll' ? css.profileGridPoll : ''}`}>{text}</span>}
    {mediaIds.length > 1 || format === 'reel' ? <span className={css.profileGridMediaBadge} aria-label={format === 'reel' ? 'Reel' : 'Carousel'}>{format === 'reel' ? <Film aria-hidden="true" /> : <LayoutGrid aria-hidden="true" />}</span> : null}
    <span className={css.profileGridOverlay}>
      <span><Heart aria-hidden="true" /> {Number(item.likes || 0)}</span>
      <span><MessageCircle aria-hidden="true" /> {Number(item.comments || 0)}</span>
    </span>
  </>;
}

export function ProfileGrid({ items, reels = false, onOpen }: { items: FeedItem[]; reels?: boolean; onOpen?: (index: number) => void }) {
  return <div className={css.profileGrid} aria-label="Post grid">
    {items.map((item, index) => <Link key={item.id} className={`${css.profileGridItem} ${reels ? css.profileGridReel : ''}`} href={postHref(item.id)} onClick={event => { if (onOpen) { event.preventDefault(); onOpen(index); } }} aria-label={`Open post from @${item.owner_handle || 'member'}`}>
      {profileGridMedia(item)}
    </Link>)}
  </div>;
}

export function PostLightbox({ items, index, me, signInHref, onClose, onPrevious, onNext, onFollow, followLabel = 'Follow', onAction, onVote, onShare }: { items: FeedItem[]; index: number; me: FeedUser | null; signInHref: string; onClose: () => void; onPrevious: () => void; onNext: () => void; onFollow?: () => void; followLabel?: string; onAction: (item: FeedItem, kind: 'like' | 'save' | 'repost', desired?: boolean) => void; onVote: (item: FeedItem, choice: number) => void; onShare: (item: FeedItem) => void }) {
  const item = items[index];
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!item) return;
    const previous = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); if (event.key === 'ArrowLeft') onPrevious(); if (event.key === 'ArrowRight') onNext(); };
    window.addEventListener('keydown', onKeyDown);
    dialog.current?.focus();
    return () => { document.documentElement.style.overflow = previous; window.removeEventListener('keydown', onKeyDown); };
  }, [item, onClose, onNext, onPrevious]);
  if (!item) return null;
  const handle = item.owner_handle || 'member';
  return <div className={css.profileLightbox} role="dialog" aria-modal="true" aria-label={`Post from @${handle}`} tabIndex={-1} ref={dialog} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={css.lightboxPanel}>
      <button type="button" className={css.lightboxClose} onClick={onClose} aria-label="Close post"><X aria-hidden="true" /></button>
      {index > 0 ? <button type="button" className={`${css.lightboxNav} ${css.lightboxPrevious}`} onClick={onPrevious} aria-label="Previous post"><ChevronLeft aria-hidden="true" /></button> : null}
      {index + 1 < items.length ? <button type="button" className={`${css.lightboxNav} ${css.lightboxNext}`} onClick={onNext} aria-label="Next post"><ChevronRight aria-hidden="true" /></button> : null}
      <div className={css.lightboxMedia}>{profileGridMedia(item)}</div>
      <div className={css.lightboxDetails}>
        <header className={css.lightboxHeader}>
          <Link href={profileHref(handle)} className={css.avatarLink}><Avatar src={item.owner_avatar} name={item.owner_name || handle} size={36} /></Link>
          <Link href={profileHref(handle)} className={css.handleLink}>@{handle}</Link>
          {onFollow ? <button type="button" className={css.lightboxFollow} onClick={onFollow}>{followLabel}</button> : null}
          <details className={css.profileMore}><summary className={css.profileIconButton} aria-label="More post options"><MoreHorizontal aria-hidden="true" /></summary><div className={css.moreMenu}><Link href={postHref(item.id)}>Open post</Link></div></details>
        </header>
        <PostCard item={item} me={me} signInHref={signInHref} detail hideHeader className={css.lightboxPost} onAction={onAction} onVote={onVote} onShare={onShare} />
      </div>
    </div>
  </div>;
}

/** Group active Stories by account: unseen accounts first, then most recent. */
export function groupStories(stories: FeedItem[]) {
  const groups = new Map<number, StoryGroup>();
  for (const story of stories) {
    const group = groups.get(story.owner) || { owner: story.owner, handle: story.owner_handle || 'member', name: story.owner_name || story.owner_handle || 'Member', avatar: story.owner_avatar || '', stories: [], unseen: false, latest: 0 };
    group.stories.push(story);
    group.unseen ||= !story.viewed;
    group.latest = Math.max(group.latest, Number(story.created || 0));
    groups.set(story.owner, group);
  }
  for (const group of groups.values()) group.stories.sort((left, right) => Number(left.created || 0) - Number(right.created || 0));
  return [...groups.values()].sort((left, right) => Number(right.unseen) - Number(left.unseen) || right.latest - left.latest);
}

export function StoriesTray({ me, mine, groups, ready, onOpen, onAdd }: { me: FeedUser | null; mine: StoryGroup | null; groups: StoryGroup[]; ready: boolean; onOpen: (group: StoryGroup, opener: HTMLElement) => void; onAdd: () => void }) {
  return <nav className={css.tray} aria-label="Stories">
    {me ? <div className={css.bubble}>
      <button type="button" className={css.bubbleButton} onClick={event => mine ? onOpen(mine, event.currentTarget) : onAdd()} aria-label={mine ? 'View your story' : 'Add to your story'}>
        <span className={`${css.ring} ${mine ? (mine.unseen ? '' : css.ringSeen) : css.ringNone}`}><span className={css.ringGap}><Avatar src={me.avatar_url} name={me.name} size={58} /></span></span>
        <span className={css.bubbleLabel}>Your story</span>
        {mine ? null : <span className={css.plus} aria-hidden="true"><Plus /></span>}
      </button>
      {mine ? <button type="button" className={css.plus} onClick={onAdd} aria-label="Add to your story"><Plus aria-hidden="true" /></button> : null}
    </div> : null}
    {groups.map(group => <div className={css.bubble} key={group.owner}>
      <button type="button" className={css.bubbleButton} onClick={event => onOpen(group, event.currentTarget)} aria-label={`${group.unseen ? 'New story' : 'Story'} from @${group.handle}`}>
        <span className={`${css.ring} ${group.unseen ? '' : css.ringSeen}`}><span className={css.ringGap}><Avatar src={group.avatar} name={group.name} size={58} /></span></span>
      </button>
      <Link className={`${css.bubbleLabel} ${css.bubbleLink} ${group.unseen ? css.bubbleLabelNew : ''}`} href={profileHref(group.handle)}>{group.handle}</Link>
    </div>)}
    {!ready && Array.from({ length: me ? 5 : 6 }, (_, index) => <div className={css.bubble} key={`placeholder-${index}`} aria-hidden="true"><span className={css.bubbleSkeleton} /><span className={css.labelSkeleton} /></div>)}
    {ready && !groups.length && !me ? <p className={css.trayEmpty}>No Stories right now.</p> : null}
  </nav>;
}

export function StoryViewer({ groups, start, opener, me, onClose, onSeen, onReply }: { groups: StoryGroup[]; start: number; opener?: HTMLElement | null; me: FeedUser | null; onClose: () => void; onSeen: (story: FeedItem) => void; onReply: (story: FeedItem, body: string) => Promise<void> }) {
  const [position, setPosition] = useState({ group: start, story: 0, direction: 0 });
  const [reply, setReply] = useState('');
  const [replyState, setReplyState] = useState('');
  const dialog = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const pointer = useRef({ x: 0, y: 0, swiped: false });
  const group = groups[position.group];
  const story = group?.stories[position.story];

  const showGroup = (index: number, direction: number) => {
    if (index < 0) return;
    if (index >= groups.length) { onClose(); return; }
    setPosition({ group: index, story: 0, direction });
    setReply(''); setReplyState('');
  };
  const next = () => { if (group && position.story + 1 < group.stories.length) setPosition({ ...position, story: position.story + 1, direction: 0 }); else showGroup(position.group + 1, 1); };
  const previous = () => { if (position.story > 0) setPosition({ ...position, story: position.story - 1, direction: 0 }); else if (position.group > 0) showGroup(position.group - 1, -1); };

  useEffect(() => { if (story) onSeen(story); }, [story?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const returnFocus = opener || document.activeElement as HTMLElement | null;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = 'hidden';
    closeButton.current?.focus();
    return () => { root.style.overflow = overflow; returnFocus?.focus?.(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Escape and the arrow keys work wherever focus is while the viewer is open.
  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keys.current(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  if (!group || !story) return null;
  const media = String(story.social?.media || story.extra?.media || '');
  const format = String(story.social?.format || story.extra?.format || 'story');
  const video = media && ['video', 'reel'].includes(format);
  const canReply = Boolean(me && me.id !== story.owner);

  keys.current = (event: KeyboardEvent) => {
    if (event.key === 'Escape') { event.preventDefault(); onClose(); return; }
    const typing = event.target instanceof HTMLElement && event.target.closest('input, textarea');
    if (!typing && event.key === 'ArrowRight') { event.preventDefault(); next(); }
    if (!typing && event.key === 'ArrowLeft') { event.preventDefault(); previous(); }
  };
  // Keep Tab inside the dialog.
  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === 'Tab' && dialog.current) {
      const focusable = [...dialog.current.querySelectorAll<HTMLElement>('button:not([disabled]), input, a[href]')].filter(element => element.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  };
  const onPointerDown = (event: ReactPointerEvent) => { pointer.current = { x: event.clientX, y: event.clientY, swiped: false }; };
  const onPointerUp = (event: ReactPointerEvent) => {
    const dx = event.clientX - pointer.current.x;
    const dy = event.clientY - pointer.current.y;
    // A horizontal swipe moves between accounts; taps are left to the previous/next zones.
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      pointer.current.swiped = true;
      showGroup(position.group + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1);
    }
  };
  const tap = (step: () => void) => () => { if (pointer.current.swiped) { pointer.current.swiped = false; return; } step(); };
  const sendReply = async (event: FormEvent) => {
    event.preventDefault();
    if (!reply.trim()) return;
    setReplyState('Sending…');
    try { await onReply(story, reply.trim()); setReply(''); setReplyState('Reply sent.'); } catch (cause) { setReplyState(cause instanceof Error ? cause.message : 'Reply failed.'); }
  };

  return <div className={css.viewer} role="dialog" aria-modal="true" aria-label={`Stories from @${group.handle}`} ref={dialog} onKeyDown={onKeyDown} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={css.viewerRow}>
      <button type="button" className={css.groupNav} onClick={() => showGroup(position.group - 1, -1)} disabled={position.group === 0} aria-label="Previous account"><ChevronLeft aria-hidden="true" /></button>
      <div className={css.viewerFrame} onPointerDown={onPointerDown} onPointerUp={onPointerUp}>
        <div className={`${css.viewerMedia} ${position.direction > 0 ? css.slideFromRight : position.direction < 0 ? css.slideFromLeft : ''}`} key={group.owner}>
          {video ? <SafeVideo key={story.id} src={mediaUrl(media)} alt={story.body || story.title || `Story from @${group.handle}`} autoPlay={!reducedMotion()} controls={reducedMotion()} muted playsInline loop /> : media ? <SafeImage key={story.id} src={mediaUrl(media)} alt={story.body || story.title || `Story from @${group.handle}`} /> : <div className={css.viewerText}>{story.body || story.title || 'Story'}</div>}
        </div>
        <button type="button" className={css.tapPrevious} onClick={tap(previous)} aria-label="Previous story" />
        <button type="button" className={css.tapNext} onClick={tap(next)} aria-label="Next story" />
        <div className={css.viewerTop}>
          <div className={css.segments} aria-label={`Story ${position.story + 1} of ${group.stories.length}`} role="img">
            {group.stories.map((item, index) => <span key={item.id} className={`${css.segment} ${index < position.story ? css.segmentDone : index === position.story ? css.segmentCurrent : ''}`} />)}
          </div>
          <div className={css.viewerHead}>
            <Avatar src={group.avatar} name={group.name} size={32} />
            <Link className={css.viewerHandle} href={profileHref(group.handle)}>@{group.handle}</Link>
            <time className={css.viewerTime} dateTime={story.created ? new Date(story.created * 1000).toISOString() : undefined} title={fullDate(story.created)}>{relativeTime(story.created)}</time>
            <button type="button" ref={closeButton} className={css.viewerClose} onClick={onClose} aria-label="Close Stories"><X aria-hidden="true" /></button>
          </div>
        </div>
        <div className={css.viewerBottom}>
          {media && story.body ? <p className={css.storyCaption}>{story.body}</p> : null}
          {canReply ? <form className={css.replyForm} onSubmit={sendReply}>
            <input value={reply} onChange={event => setReply(event.target.value)} maxLength={5000} placeholder={`Reply to @${group.handle}…`} aria-label={`Reply to @${group.handle}`} />
            <button type="submit" disabled={!reply.trim()} aria-label="Send reply"><Send aria-hidden="true" /></button>
          </form> : null}
          <p className={css.replyState} role="status">{replyState}</p>
        </div>
      </div>
      <button type="button" className={css.groupNav} onClick={() => showGroup(position.group + 1, 1)} aria-label={position.group + 1 < groups.length ? 'Next account' : 'Close Stories'}><ChevronRight aria-hidden="true" /></button>
    </div>
  </div>;
}

/** Fires on a second tap within 320ms near the first; drags (carousel swipes) are ignored. */
function useDoubleTap(onDoubleTap: () => void) {
  const down = useRef({ x: 0, y: 0 });
  const last = useRef({ time: 0, x: 0, y: 0 });
  return {
    onPointerDown: (event: ReactPointerEvent) => { down.current = { x: event.clientX, y: event.clientY }; },
    onPointerUp: (event: ReactPointerEvent) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (Math.hypot(event.clientX - down.current.x, event.clientY - down.current.y) > 10) return;
      const close = Math.hypot(event.clientX - last.current.x, event.clientY - last.current.y) < 40;
      if (event.timeStamp - last.current.time < 320 && close) { last.current.time = 0; onDoubleTap(); }
      else last.current = { time: event.timeStamp, x: event.clientX, y: event.clientY };
    }
  };
}

function quoteSize(text: string) { return text.length <= 70 ? css.quoteXL : text.length <= 160 ? css.quoteL : css.quoteM; }

export function PostCard({ item, me, onAction, onVote, onShare, signInHref, detail = false, hideHeader = false, className = '' }: { item: FeedItem; me: FeedUser | null; onAction: (item: FeedItem, kind: 'like' | 'save' | 'repost', desired?: boolean) => void; onVote: (item: FeedItem, choice: number) => void | Promise<void>; onShare: (item: FeedItem) => void; signInHref: string; detail?: boolean; hideHeader?: boolean; className?: string }) {
  const extra = item.extra || {};
  const format = String(item.social?.format || extra.format || 'text');
  const mediaIds = item.social?.media_ids?.length ? item.social.media_ids : (item.social?.media || extra.media ? [String(item.social?.media || extra.media)] : []);
  const options = item.social?.options || (Array.isArray(extra.options) ? extra.options as string[] : []);
  const handle = item.owner_handle || 'member';
  const title = String(item.title || '');
  const body = String(item.body || '');
  const textOnly = !mediaIds.length || format === 'audio';
  const truncated = body.length > 280;
  // A Discover poll (lib/discover-poll.ts) shows its branded voting body in place of the quote card.
  const pollCopy = format === 'poll' && options.length ? communityPollCopy(extra) : null;
  const [burst, setBurst] = useState(0);
  const [slide, setSlide] = useState(0);
  const [comments, setComments] = useState<Comment[] | null>(item.comment_items || null);
  // The post page (detail) shows the whole thread; feed cards link to it instead.
  const [showComments, setShowComments] = useState(detail);
  const [commentCount, setCommentCount] = useState(Number(item.comments || 0));
  const [draft, setDraft] = useState('');
  const [commentState, setCommentState] = useState('');
  const commentInput = useRef<HTMLInputElement>(null);
  const moreMenu = useRef<HTMLDetailsElement>(null);

  useEffect(() => { setCommentCount(Number(item.comments || 0)); }, [item.comments]);
  useEffect(() => {
    if (!burst) return;
    const timer = window.setTimeout(() => setBurst(0), 850);
    return () => window.clearTimeout(timer);
  }, [burst]);

  // Double-tap only ever likes (never unlikes); signed-out readers get no burst rather than a surprise redirect.
  const like = () => { if (!me) return; setBurst(value => value + 1); onAction(item, 'like', true); };
  const doubleTap = useDoubleTap(like);

  const loadComments = async () => {
    setCommentState('Loading comments…');
    try {
      const response = await fetch(`/api/social/comments/${item.id}/page`, { credentials: 'include' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Comments are unavailable.');
      setComments(payload.items || []);
      setCommentState('');
    } catch (cause) { setCommentState(cause instanceof Error ? cause.message : 'Comments are unavailable.'); }
  };
  useEffect(() => { if (detail && !comments && Number(item.comments || 0)) void loadComments(); }, [detail, item.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const focusComment = async () => {
    if (!showComments) { setShowComments(true); if (!comments && commentCount) void loadComments(); }
    if (me) commentInput.current?.focus(); else window.location.href = signInHref;
  };
  const postComment = async (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setCommentState('Posting…');
    try {
      const response = await fetch(`/api/records/${item.id}/comments`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body: text }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || payload.detail || 'Comment failed.');
      setDraft('');
      setCommentCount(count => count + 1);
      setComments(list => [...(list || []), payload]);
      setShowComments(true);
      setCommentState('');
    } catch (cause) { setCommentState(cause instanceof Error ? cause.message : 'Comment failed.'); }
  };
  const closeMenu = () => moreMenu.current?.removeAttribute('open');

  const quoteText = truncated ? `${body.slice(0, 240).trimEnd()}…` : body;
  const variant = [css.quoteCitron, css.quoteRose, css.quoteGold][item.id % 3];
  let frame: ReactNode;
  if (pollCopy) {
    frame = <CommunityPoll postId={item.id} copy={pollCopy} question={title} body={body} options={options} votes={options.map((_, index) => Number(item.social?.votes?.[index] || 0))} myVote={item.social?.my_vote ?? null} signedIn={Boolean(me)} signInHref={signInHref} onVote={choice => onVote(item, choice)} />;
  } else if (!textOnly && (format === 'video' || format === 'reel')) {
    frame = <div className={css.frame}><SafeVideo src={mediaUrl(mediaIds[0])} controls playsInline preload="metadata" alt={title || `Video from @${handle}`} /></div>;
  } else if (!textOnly) {
    frame = <div className={css.frame} {...doubleTap}>
      {mediaIds.length > 1 ? <>
        <div className={css.carousel} onScroll={event => setSlide(Math.round(event.currentTarget.scrollLeft / Math.max(1, event.currentTarget.clientWidth)))} tabIndex={0} aria-label={`${mediaIds.length} images. Scroll for more.`}>
          {mediaIds.map((media, index) => <SafeImage key={media} className={css.slide} src={mediaUrl(media)} alt={`${title || `Post from @${handle}`} (${index + 1} of ${mediaIds.length})`} loading={index ? 'lazy' : undefined} draggable={false} />)}
        </div>
        <span className={css.slideCount} aria-hidden="true">{slide + 1}/{mediaIds.length}</span>
      </> : <SafeImage src={mediaUrl(mediaIds[0])} alt={title || body.slice(0, 120) || `Post from @${handle}`} draggable={false} />}
      {burst ? <span className={css.burst} key={burst} aria-hidden="true"><Heart /></span> : null}
    </div>;
  } else {
    frame = <div className={`${css.frame} ${css.frameSquare} ${css.quote} ${variant}`} {...doubleTap}>
      <span className={css.quoteMark} aria-hidden="true">“</span>
      {title ? <span className={css.quoteTitle}>{title}</span> : null}
      {quoteText ? <p className={`${css.quoteBody} ${quoteSize(`${title} ${quoteText}`)}`}>{quoteText}</p> : null}
      <span className={css.quoteHandle}>@{handle}</span>
      {format === 'audio' && mediaIds[0] ? <SafeAudio className={css.quoteAudio} src={mediaUrl(mediaIds[0])} /> : null}
      {burst ? <span className={css.burst} key={burst} aria-hidden="true"><Heart /></span> : null}
    </div>;
  }

  const likes = Number(item.likes || 0);
  return <article ref={me?.id === item.owner ? undefined : impressionRef(item.id)} className={`${css.post} ${className}`} aria-label={`Post from @${handle}`}>
    {!hideHeader && <header className={css.postHead}>
      <Link href={profileHref(handle)} className={css.avatarLink} tabIndex={-1} aria-hidden="true"><Avatar src={item.owner_avatar} name={item.owner_name || handle} size={36} /></Link>
      <div className={css.postWho}>
        <span className={css.handleRow}>{pollCopy && item.owner_name
          // A Discover poll names its author in full: display name, then @handle.
          ? <><Link href={profileHref(handle)} className={`${css.handle} ${css.handleLink}`}>{item.owner_name}</Link><span className={css.time}>@{handle}</span></>
          : <Link href={profileHref(handle)} className={`${css.handle} ${css.handleLink}`}>@{handle}</Link>}</span>
        <Link href={postHref(item.id)} className={css.timeLink} aria-label={`Open post from ${fullDate(item.created)}`}><time className={css.time} dateTime={item.created ? new Date(item.created * 1000).toISOString() : undefined} title={fullDate(item.created)}>{relativeTime(item.created)}</time></Link>
      </div>
      <details className={css.more} ref={moreMenu}>
        <summary className={css.iconButton} aria-label="More options"><MoreHorizontal aria-hidden="true" /></summary>
        <div className={css.moreMenu}>
          <button type="button" onClick={() => { closeMenu(); if (me) onAction(item, 'repost'); else window.location.href = signInHref; }}>{item.reposted ? 'Undo repost' : 'Repost'}{Number(item.reposts || 0) ? ` (${Number(item.reposts)})` : ''}</button>
          <button type="button" onClick={() => { closeMenu(); onShare(item); }}>Send in a message</button>
        </div>
      </details>
    </header>}
    {frame}
    <div className={css.actions}>
      <button type="button" className={`${css.iconButton} ${item.liked ? css.liked : ''}`} aria-pressed={Boolean(item.liked)} aria-label={item.liked ? 'Unlike' : 'Like'} onClick={event => { event.stopPropagation(); if (!me) { window.location.href = signInHref; return; } onAction(item, 'like'); }}><Heart aria-hidden="true" /></button>
      {detail
        ? <button type="button" className={css.iconButton} aria-label="Comment" onClick={event => { event.stopPropagation(); void focusComment(); }}><MessageCircle aria-hidden="true" /></button>
        : <Link className={css.iconButton} href={postHref(item.id)} aria-label={commentCount ? `View ${commentCount} comments` : 'Comment'}><MessageCircle aria-hidden="true" /></Link>}
      <button type="button" className={css.iconButton} aria-label="Share post" onClick={event => { event.stopPropagation(); onShare(item); }}><Send aria-hidden="true" /></button>
      <button type="button" className={`${css.iconButton} ${css.bookmark} ${item.saved ? css.saved : ''}`} aria-pressed={Boolean(item.saved)} aria-label={item.saved ? 'Remove from saved' : 'Save'} onClick={event => { event.stopPropagation(); if (!me) { window.location.href = signInHref; return; } onAction(item, 'save'); }}><Bookmark aria-hidden="true" /></button>
    </div>
    <div className={css.footer}>
      {format === 'poll' && options.length && !pollCopy ? <div className={css.poll}>{options.map((option, index) => {
        const votes = Number(item.social?.votes?.[index] || 0);
        const total = (item.social?.votes || []).reduce((sum, value) => sum + Number(value || 0), 0);
        return <button type="button" key={option} className={`${css.pollOption} ${item.social?.my_vote === index ? css.pollMine : ''}`} style={{ '--share': `${total ? Math.round(votes / total * 100) : 0}%` } as CSSProperties} onClick={() => { if (me) onVote(item, index); else window.location.href = signInHref; }} aria-pressed={item.social?.my_vote === index}><span>{option}</span><span>{votes}</span></button>;
      })}</div> : null}
      <p className={css.likes}>{likes ? `${likes.toLocaleString()} ${likes === 1 ? 'like' : 'likes'}` : 'Be the first to like this'}</p>
      {pollCopy ? <CommunityPollPrompt copy={pollCopy} /> : null}
      {!pollCopy && (!textOnly || truncated || detail) ? <p className={css.caption}><Link href={profileHref(handle)} className={css.handleLink}>@{handle}</Link>{title ? <span className={css.captionTitle}>{title}</span> : null}{body ? (detail ? <span className={css.captionBody}>{body}</span> : <Link href={postHref(item.id)} className={css.captionBody}>{body}</Link>) : null}</p> : null}
      {commentCount > 0 && !detail ? <Link className={css.viewComments} href={postHref(item.id)}>{commentCount === 1 ? 'View 1 comment' : `View all ${commentCount} comments`}</Link> : null}
      {showComments && comments?.length ? <ul className={css.commentList}>{comments.map(comment => <li key={comment.id}><Link href={profileHref(comment.author?.handle || '')} className={css.handleLink}>@{comment.author?.handle || 'member'}</Link> {comment.body}</li>)}</ul> : null}
      {me ? <form className={css.addComment} onSubmit={postComment}>
        <input ref={commentInput} value={draft} onChange={event => setDraft(event.target.value)} maxLength={5000} placeholder={pollCopy ? 'Tell us why…' : 'Add a comment…'} aria-label={`Add a comment to the post from @${handle}`} />
        <button type="submit" disabled={!draft.trim()}>Post</button>
      </form> : <a className={css.signInComment} href={signInHref}>Sign in to comment</a>}
      {commentState ? <p className={css.commentState} role="status">{commentState}</p> : null}
    </div>
  </article>;
}

export function PostSkeleton() {
  return <div className={css.post} aria-hidden="true">
    <div className={css.postHead}><span className={css.bubbleSkeleton} style={{ width: 36, height: 36 }} /><span className={css.labelSkeleton} style={{ width: 120 }} /></div>
    <div className={`${css.frame} ${css.frameSkeleton}`} />
    <div className={css.footer}><span className={css.labelSkeleton} style={{ width: 90, margin: '14px 0' }} /></div>
  </div>;
}

export function ComposerBar({ me, open, signInHref, onOpen }: { me: FeedUser | null; open: boolean; signInHref: string; onOpen: (format?: string) => void }) {
  return <div className={css.composerBar}>
    <Avatar src={me?.avatar_url} name={me?.name || 'S'} size={36} />
    {me ? <>
      <button type="button" className={css.startPost} aria-expanded={open} aria-controls="feed-composer" onClick={() => onOpen()}>Start a post…</button>
      <button type="button" className={css.iconButton} aria-label="Start a photo post" onClick={() => onOpen('photo')}><ImagePlus aria-hidden="true" /></button>
    </> : <a className={css.startPost} href={signInHref}>Sign in to start a post…</a>}
  </div>;
}

export function FeedRail({ me, suggestions, onFollow, signInHref }: { me: FeedUser | null; suggestions: FeedPerson[]; onFollow: (person: FeedPerson) => void; signInHref: string }) {
  return <aside className={css.rail} aria-label="Account and suggestions">
    {me ? <div className={css.railMe}>
      <Link href="/social/profile" className={css.avatarLink} tabIndex={-1} aria-hidden="true"><Avatar src={me.avatar_url} name={me.name} size={48} /></Link>
      <div className={css.railWho}><Link href="/social/profile" className={css.handleLink}>@{me.handle}</Link><span>{me.name}</span></div>
    </div> : <div className={css.railMe}>
      <div className={css.railWho}><strong>Join the conversation</strong><span>Read freely. Sign in to post, follow and comment.</span></div>
      <a className={css.railLink} href={signInHref}>Sign in</a>
    </div>}
    {me && suggestions.length ? <section className={css.suggested} aria-labelledby="suggested-title">
      <h2 id="suggested-title" className={css.railTitle}>Suggested for you</h2>
      <ul>{suggestions.map(person => <li key={person.id}>
        <Link href={profileHref(person.handle)} className={css.avatarLink} tabIndex={-1} aria-hidden="true"><Avatar src={person.avatar} name={person.name} size={36} /></Link>
        <div className={css.railWho}><span className={css.handleRow}><Link href={profileHref(person.handle)} className={css.handleLink}>@{person.handle}</Link></span><span>{person.bio ? person.bio : person.name}</span></div>
        <button type="button" className={`${css.followButton} ${person.following || person.follow_request_pending ? css.following : ''}`} onClick={event => { event.stopPropagation(); onFollow(person); }} aria-pressed={Boolean(person.following || person.follow_request_pending)} aria-label={`${person.following ? 'Following' : person.follow_request_pending ? 'Requested' : 'Follow'} @${person.handle}`}>{person.following ? 'Following' : person.follow_request_pending ? 'Requested' : 'Follow'}</button>
      </li>)}</ul>
    </section> : null}
  </aside>;
}
