'use client';

import { type CSSProperties, type FormEvent, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { impressionRef } from '@/lib/live/track-views';
import { CommunityPollPrompt, communityPollCopy } from './CommunityPoll';
import PostMedia from './PostMedia';
import { CommentPanel } from './SocialComments';
import { SocialIcon, type SocialIconName } from './SocialIcons';
import { Avatar, FounderBadge, SafeImage, StoryMedia, fullDate, isFounder, longTime, mediaUrl, postHref, postMedia, profileHref, reducedMotion, relativeTime, useDialog, type FeedItem, type FeedProfile, type FeedUser, type PostAction, type SafetyActions, type ProfileDraft, type ProfileHighlight, type ProfileTab, type StoryGroup } from './SocialShared';
import { cleanChoices, type ProfileLook } from '@/lib/profile-look';
import { ProfileTools, VisitorActions, cinematicFonts } from './CinematicHeader';
import MemberBanner from './MemberBanner';
import ProfileLookEditor, { draftedLook, type LookDraft } from './ProfileLookEditor';
import YourStats from './YourStats';
import { WelcomeTile } from './WelcomePost';
import banner from './CinematicHeader.module.css';
import css from './Feed.module.css';

/* ---------- Stories ---------- */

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
        <span className={`${css.ring} ${mine ? (mine.unseen ? '' : css.ringSeen) : css.ringNone}`}><span className={css.ringGap}><Avatar src={me.avatar_url} name={me.name} size={56} /></span></span>
        <span className={css.bubbleLabel}>Your story</span>
      </button>
      <button type="button" className={css.plus} onClick={onAdd} aria-label="Add to your story"><SocialIcon name="plus" /></button>
    </div> : null}
    {groups.map(group => <div className={css.bubble} key={group.owner}>
      <button type="button" className={css.bubbleButton} onClick={event => onOpen(group, event.currentTarget)} aria-label={`${group.unseen ? 'New story' : 'Story'} from @${group.handle}`}>
        <span className={`${css.ring} ${group.unseen ? '' : css.ringSeen}`}><span className={css.ringGap}><Avatar src={group.avatar} name={group.name} size={56} /></span></span>
        <span className={`${css.bubbleLabel} ${group.unseen ? css.bubbleLabelNew : ''}`}>{group.handle}</span>
      </button>
    </div>)}
    {!ready && Array.from({ length: 6 }, (_, index) => <div className={css.bubble} key={`placeholder-${index}`} aria-hidden="true"><span className={css.bubbleSkeleton} /><span className={css.labelSkeleton} /></div>)}
    {ready && !groups.length && !me ? <p className={css.trayEmpty}>No Stories right now.</p> : null}
  </nav>;
}

export function StoryViewer({ groups, start, me, paused: covered, onDelete, onReport, onBlock, onClose, onSeen, onReply }: SafetyActions & { groups: StoryGroup[]; start: number; me: FeedUser | null; paused: boolean; onClose: () => void; onSeen: (story: FeedItem) => void; onReply: (story: FeedItem, body: string) => Promise<void> }) {
  const [position, setPosition] = useState({ group: start, story: 0, direction: 0 });
  const [reply, setReply] = useState('');
  const [replyFocus, setReplyFocus] = useState(false);
  const [held, setHeld] = useState(false);
  const [replyState, setReplyState] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);
  const pointer = useRef({ x: 0, y: 0, time: 0, handled: false });
  const group = groups[position.group];
  const story = group?.stories[position.story];
  useDialog(dialog, onClose);

  const showGroup = (index: number, direction: number) => {
    if (index < 0) return;
    if (index >= groups.length) { onClose(); return; }
    setPosition({ group: index, story: 0, direction });
    setReply(''); setReplyState('');
  };
  const next = () => { if (group && position.story + 1 < group.stories.length) setPosition({ ...position, story: position.story + 1, direction: 0 }); else showGroup(position.group + 1, 1); };
  const previous = () => { if (position.story > 0) setPosition({ ...position, story: position.story - 1, direction: 0 }); else if (position.group > 0) showGroup(position.group - 1, -1); };

  useEffect(() => { if (story) onSeen(story); }, [story?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // The arrow keys work wherever focus is while the viewer is open (Escape and Tab: useDialog).
  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keys.current = event => {
    if (event.target instanceof HTMLElement && event.target.closest('input, textarea')) return;
    if (event.key === 'ArrowRight') { event.preventDefault(); next(); }
    if (event.key === 'ArrowLeft') { event.preventDefault(); previous(); }
  };
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keys.current(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  if (!group || !story) return null;
  const media = postMedia(story).ids[0] || '';
  const canReply = Boolean(me && me.id !== story.owner);
  // Stories move on by themselves, but never under a finger, while replying, or against reduced motion.
  const autoplay = !reducedMotion();
  const paused = covered || menuOpen || held || replyFocus || Boolean(reply) || Boolean(replyState);

  const onPointerDown = (event: ReactPointerEvent) => { pointer.current = { x: event.clientX, y: event.clientY, time: event.timeStamp, handled: false }; setHeld(true); };
  const onPointerUp = (event: ReactPointerEvent) => {
    setHeld(false);
    const dx = event.clientX - pointer.current.x;
    const dy = event.clientY - pointer.current.y;
    // A horizontal swipe moves between accounts, a downward one closes; a long press only pauses.
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) { pointer.current.handled = true; showGroup(position.group + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1); }
    else if (event.timeStamp - pointer.current.time > 400) pointer.current.handled = true;
  };
  const tap = (step: () => void) => () => { if (pointer.current.handled) { pointer.current.handled = false; return; } step(); };
  const sendReply = async (event: FormEvent) => {
    event.preventDefault();
    if (!reply.trim()) return;
    setReplyState('Sending…');
    try { await onReply(story, reply.trim()); setReply(''); setReplyState('Reply sent.'); window.setTimeout(() => setReplyState(''), 1500); } catch (cause) { setReplyState(cause instanceof Error ? cause.message : 'Reply failed.'); }
  };

  return <div className={css.viewer} role="dialog" aria-modal="true" aria-label={`Stories from @${group.handle}`} tabIndex={-1} ref={dialog} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={css.viewerRow}>
      <button type="button" className={css.groupNav} onClick={() => showGroup(position.group - 1, -1)} disabled={position.group === 0} aria-label="Previous account"><SocialIcon name="left" /></button>
      <div className={css.viewerFrame} onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerCancel={() => setHeld(false)}>
        <div className={`${css.viewerMedia} ${position.direction > 0 ? css.slideFromRight : position.direction < 0 ? css.slideFromLeft : ''}`} key={group.owner}>
          {media ? <StoryMedia key={story.id} src={mediaUrl(media)} alt={story.body || story.title || `Story from @${group.handle}`} /> : <div className={css.viewerText}>{story.body || story.title || 'Story'}</div>}
        </div>
        <button type="button" className={css.tapPrevious} onClick={tap(previous)} aria-label="Previous story" />
        <button type="button" className={css.tapNext} onClick={tap(next)} aria-label="Next story" />
        <div className={css.viewerTop}>
          <div className={css.segments} aria-label={`Story ${position.story + 1} of ${group.stories.length}`} role="img">
            {group.stories.map((item, index) => <span key={item.id} className={`${css.segment} ${index < position.story ? css.segmentDone : ''}`}>
              {index === position.story ? <i key={story.id} className={autoplay ? css.segmentRun : css.segmentFull} style={{ animationPlayState: paused ? 'paused' : 'running' }} onAnimationEnd={next} /> : null}
            </span>)}
          </div>
          <div className={css.viewerHead}>
            <Avatar src={group.avatar} name={group.name} size={32} />
            <Link className={css.handleLink} href={profileHref(group.handle)}>{group.handle}</Link>
            {isFounder(group.handle) ? <FounderBadge /> : null}
            <time className={css.viewerTime} dateTime={story.created ? new Date(story.created * 1000).toISOString() : undefined} title={fullDate(story.created)}>{relativeTime(story.created)}</time>
            <div className={css.pushRight} onPointerDown={event => event.stopPropagation()}><Menu onToggle={setMenuOpen}>{close => <SafetyItems item={story} own={me?.id === story.owner} handle={group.handle} onDelete={onDelete} onReport={onReport} onBlock={onBlock} close={close} />}</Menu></div>
            <button type="button" className={css.iconButton} onClick={onClose} aria-label="Close Stories"><SocialIcon name="close" /></button>
          </div>
        </div>
        <div className={css.viewerBottom} onPointerDown={event => event.stopPropagation()}>
          {media && story.body ? <p className={css.storyCaption}>{story.body}</p> : null}
          {canReply ? <form className={css.replyForm} onSubmit={sendReply}>
            <input value={reply} onChange={event => setReply(event.target.value)} onFocus={() => setReplyFocus(true)} onBlur={() => setReplyFocus(false)} maxLength={5000} placeholder={`Reply to ${group.handle}…`} aria-label={`Reply to @${group.handle}`} />
            <button type="submit" className={css.iconButton} disabled={!reply.trim()} aria-label="Send reply"><SocialIcon name="share" /></button>
          </form> : null}
          <p className={css.replyState} role="status">{replyState}</p>
        </div>
      </div>
      <button type="button" className={css.groupNav} onClick={() => showGroup(position.group + 1, 1)} aria-label={position.group + 1 < groups.length ? 'Next account' : 'Close Stories'}><SocialIcon name="right" /></button>
    </div>
  </div>;
}

/* ---------- Posts ---------- */

const CAPTION_LIMIT = 125;

function Caption({ item, full }: { item: FeedItem; full: boolean }) {
  const [open, setOpen] = useState(full);
  const handle = item.owner_handle || 'member';
  const body = String(item.body || '');
  const firstLines = body.split('\n').slice(0, 2).join('\n');
  const short = firstLines.length > CAPTION_LIMIT ? firstLines.slice(0, CAPTION_LIMIT).trimEnd() : firstLines;
  const cut = !open && short.length < body.length;
  return <p className={css.caption}>
    <Link href={profileHref(handle)} className={css.handleLink}>{handle}</Link>
    {item.title ? <span className={css.captionTitle}>{item.title}</span> : null}
    {cut ? <>{short}… <button type="button" className={css.moreButton} onClick={() => setOpen(true)} aria-label="Show the full caption">more</button></> : body}
  </p>;
}

/** What a post is called where it is deleted. */
export const postNoun = (item: FeedItem) => { const { format } = postMedia(item); return format === 'story' || format === 'poll' || format === 'reel' ? format : 'post'; };

/** The three-dot menu. It closes when the page is pressed anywhere else. */
function Menu({ children, onToggle }: { children: (close: () => void) => ReactNode; onToggle?: (open: boolean) => void }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const close = () => menu.current?.removeAttribute('open');
  useEffect(() => {
    const outside = (event: Event) => { if (menu.current?.open && !menu.current.contains(event.target as Node)) close(); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, []);
  return <details className={css.more} ref={menu} onToggle={event => onToggle?.(event.currentTarget.open)}>
    <summary className={css.iconButton} aria-label="More options"><SocialIcon name="more" /></summary>
    <div className={css.moreMenu}>{children(close)}</div>
  </details>;
}

function SafetyItems({ item, own, handle, onDelete, onReport, onBlock, close }: SafetyActions & { item: FeedItem; own: boolean; handle: string; close: () => void }) {
  if (own) return <button type="button" className={css.dangerItem} onClick={() => { close(); onDelete(item); }}>Delete {postNoun(item)}</button>;
  return <>
    <button type="button" className={css.dangerItem} onClick={() => { close(); onReport(item); }}>Report {postMedia(item).format === 'story' ? 'story' : 'post'}</button>
    <button type="button" className={css.dangerItem} onClick={() => { close(); onBlock({ id: item.owner, handle }); }}>Block @{handle}</button>
  </>;
}

/** What Sir William can do with his welcome post. */
export type WelcomeAction = (item: FeedItem, action: 'edit' | 'pin' | 'unpin') => void;

export function PostMenu({ item, me, signInHref, onAction, onShare, onDelete, onReport, onBlock, onWelcome }: SafetyActions & { item: FeedItem; me: FeedUser | null; signInHref: string; onAction: PostAction; onShare: (item: FeedItem) => void; onWelcome?: WelcomeAction }) {
  const [copied, setCopied] = useState(false);
  const copy = async (close: () => void) => {
    try { await navigator.clipboard.writeText(new URL(postHref(item.id), window.location.origin).href); setCopied(true); window.setTimeout(() => { close(); setCopied(false); }, 900); } catch { close(); }
  };
  return <Menu>{close => <>
    {onWelcome && me?.id === item.owner && (item.welcome || item.welcome_offer) ? <>
      {item.welcome ? <button type="button" onClick={() => { close(); onWelcome(item, 'edit'); }}>Edit post</button> : null}
      <button type="button" onClick={() => { close(); onWelcome(item, item.welcome?.pinned ? 'unpin' : 'pin'); }}>{item.welcome?.pinned ? 'Unpin welcome post' : item.welcome ? 'Pin welcome post' : 'Pin as welcome post'}</button>
    </> : null}
    <button type="button" onClick={() => { close(); if (me) onAction(item, 'repost'); else window.location.href = signInHref; }}>{item.reposted ? 'Undo repost' : 'Repost'}{Number(item.reposts || 0) ? ` (${Number(item.reposts)})` : ''}</button>
    <button type="button" onClick={() => { close(); onShare(item); }}>Send in a message</button>
    <Link href={postHref(item.id)}>Go to post</Link>
    <button type="button" onClick={() => void copy(close)}>{copied ? 'Link copied' : 'Copy link'}</button>
    <SafetyItems item={item} own={me?.id === item.owner} handle={item.owner_handle || 'member'} onDelete={onDelete} onReport={onReport} onBlock={onBlock} close={close} />
  </>}</Menu>;
}

export function PostHeader({ item, menu }: { item: FeedItem; menu?: ReactNode }) {
  const handle = item.owner_handle || 'member';
  // A Discover poll names its author in full: display name, then @handle.
  const named = Boolean(communityPollCopy(item.extra) && item.owner_name);
  return <header className={css.postHead}>
    <Link href={profileHref(handle)} className={css.avatarLink} tabIndex={-1} aria-hidden="true"><Avatar src={item.owner_avatar} name={item.owner_name || handle} size={36} /></Link>
    <div className={css.postWho}>
      <Link href={profileHref(handle)} className={css.handleLink}>{named ? item.owner_name : handle}</Link>
      {named || isFounder(handle) ? <span className={css.postSub}>{named ? <span>@{handle}</span> : null}{isFounder(handle) ? <FounderBadge /> : null}</span> : null}
    </div>
    {menu}
  </header>;
}

type PostCardProps = SafetyActions & { item: FeedItem; me: FeedUser | null; signInHref: string; onAction: PostAction; onVote: (item: FeedItem, choice: number) => void | Promise<void>; onShare: (item: FeedItem) => void; onComments: (item: FeedItem) => void; onPosted: (item: FeedItem) => void; onWelcome?: WelcomeAction };

export function PostCard({ item, me, signInHref, onAction, onVote, onShare, onDelete, onReport, onBlock, onComments, onPosted, onWelcome, detail = false, hideMedia = false, eager = false }: PostCardProps & { detail?: boolean; hideMedia?: boolean; eager?: boolean }) {
  const { format, ids } = postMedia(item);
  const options = item.social?.options || [];
  const handle = item.owner_handle || 'member';
  const body = String(item.body || '');
  const textOnly = !ids.length || format === 'audio';
  const pollCopy = format === 'poll' && options.length ? communityPollCopy(item.extra) : null;
  const likes = Number(item.likes || 0);
  const comments = Number(item.comments || 0);
  const signIn = () => { window.location.href = signInHref; };
  const openComments = (event: MouseEvent<HTMLElement>) => { if (detail) event.currentTarget.closest('article')?.querySelector<HTMLElement>('input[aria-label="Add a comment"]')?.focus(); else onComments(item); };
  const action = (icon: SocialIconName, label: string, onClick: (event: MouseEvent<HTMLElement>) => void, state = '', pressed?: boolean) => <button type="button" className={`${css.iconButton} ${state}`} aria-label={label} aria-pressed={pressed} onClick={onClick}><SocialIcon name={icon} /></button>;

  return <article ref={me?.id === item.owner ? undefined : impressionRef(item.id)} className={css.post} aria-label={`Post from @${handle}`}>
    <PostHeader item={item} menu={<PostMenu item={item} me={me} signInHref={signInHref} onAction={onAction} onShare={onShare} onDelete={onDelete} onReport={onReport} onBlock={onBlock} onWelcome={onWelcome} />} />
    {hideMedia ? null : <PostMedia item={item} me={me} signInHref={signInHref} eager={eager} onLike={() => onAction(item, 'like', true)} onVote={choice => onVote(item, choice)} />}
    <div className={css.actions}>
      {action('heart', item.liked ? 'Unlike' : 'Like', () => me ? onAction(item, 'like') : signIn(), item.liked ? css.liked : '', Boolean(item.liked))}
      {action('comment', 'Comment', openComments)}
      {action('share', 'Send in a message', () => onShare(item))}
      {action('bookmark', item.saved ? 'Remove from saved' : 'Save', () => me ? onAction(item, 'save') : signIn(), `${css.pushRight} ${item.saved ? css.saved : ''}`, Boolean(item.saved))}
    </div>
    <div className={css.footer}>
      {format === 'poll' && options.length && !pollCopy ? <div className={css.poll}>{options.map((option, index) => {
        const votes = Number(item.social?.votes?.[index] || 0);
        const total = (item.social?.votes || []).reduce((sum, value) => sum + Number(value || 0), 0);
        const mine = item.social?.my_vote === index;
        return <button type="button" key={option} className={`${css.pollOption} ${mine ? css.pollMine : ''}`} style={{ '--share': `${total ? Math.round(votes / total * 100) : 0}%` } as CSSProperties} onClick={() => { if (me) void onVote(item, index); else signIn(); }} aria-pressed={mine}><span>{option}</span><span>{votes}</span></button>;
      })}</div> : null}
      <p className={css.likes}>{likes ? `${likes.toLocaleString()} ${likes === 1 ? 'like' : 'likes'}` : 'Be the first to like this'}</p>
      {pollCopy ? <CommunityPollPrompt copy={pollCopy} /> : null}
      {!pollCopy && !item.welcome && (!textOnly || body.length > 280 || detail) && (body || item.title) ? <Caption key={item.id} item={item} full={detail} /> : null}
      {comments && !detail ? <button type="button" className={css.viewComments} onClick={openComments}>{comments === 1 ? 'View 1 comment' : `View all ${comments.toLocaleString()} comments`}</button> : null}
      <Link href={postHref(item.id)} className={css.timestamp} title={fullDate(item.created)}><time dateTime={item.created ? new Date(item.created * 1000).toISOString() : undefined}>{longTime(item.created)}</time></Link>
    </div>
    {detail ? <CommentPanel key={item.id} item={item} me={me} signInHref={signInHref} placeholder={pollCopy ? 'Tell us why…' : undefined} onPosted={onPosted} /> : null}
  </article>;
}

export function PostSkeleton() {
  return <div className={css.post} aria-hidden="true">
    <div className={css.postHead}><span className={css.avatarSkeleton} /><span className={css.labelSkeleton} style={{ width: 120 }} /></div>
    <div className={`${css.frame} ${css.frameSkeleton}`} />
    <div className={css.footer}><span className={css.labelSkeleton} style={{ width: 90, margin: '14px 0' }} /></div>
  </div>;
}

/* ---------- Grids, profile and lightbox ---------- */

export function MediaGrid({ items, label, onOpen }: { items: FeedItem[]; label: string; onOpen: (item: FeedItem) => void }) {
  return <div className={css.mediaGrid} role="group" aria-label={label}>{items.map(item => {
    const { format, ids } = postMedia(item);
    const text = String(item.title || item.body || 'Post');
    const video = format === 'video' || format === 'reel';
    return <Link key={item.id} className={css.gridItem} href={postHref(item.id)} onClick={event => { if (event.metaKey || event.ctrlKey || event.shiftKey) return; event.preventDefault(); onOpen(item); }} aria-label={`${video ? 'Video' : 'Post'} from @${item.owner_handle || 'member'}: ${text.slice(0, 80)}`}>
      {item.welcome ? <WelcomeTile item={item} /> : ids[0] && video ? <video src={mediaUrl(ids[0])} muted playsInline preload="metadata" tabIndex={-1} /> : ids[0] && format !== 'audio' ? <SafeImage src={mediaUrl(ids[0])} alt="" loading="lazy" /> : <span className={`${css.gridText} ${format === 'poll' ? css.gridPoll : ''}`}><span>{text}</span></span>}
      {video || ids.length > 1 ? <span className={css.gridBadge}><SocialIcon name={video ? 'reels' : 'layers'} /></span> : null}
      <span className={css.gridOverlay} aria-hidden="true"><span><SocialIcon name="heart" />{Number(item.likes || 0)}</span><span><SocialIcon name="comment" />{Number(item.comments || 0)}</span></span>
    </Link>;
  })}</div>;
}

export function GridSkeleton() {
  return <div className={css.mediaGrid} aria-hidden="true">{Array.from({ length: 9 }, (_, index) => <span key={index} className={`${css.gridItem} ${css.frameSkeleton}`} />)}</div>;
}

const profileTabs: Array<{ key: ProfileTab; label: string; icon: SocialIconName }> = [
  { key: 'posts', label: 'Posts', icon: 'grid' }, { key: 'reels', label: 'Reels', icon: 'reels' }, { key: 'saved', label: 'Saved', icon: 'bookmark' }
];

/** A member's profile: the cinematic banner every account has, then their own stats, highlights and tabs. */
export function ProfileHeader({ account, own, executive, menu, onBack, onNotice, onBlock, editing, draft, tab, busy, highlights, hasStory, unseenStory, onStory, onEdit, onSave, onCancel, onFollow, onMessage, onTabChange, onHighlightOpen, onFieldChange }: {
  account: FeedProfile; own: boolean; editing: boolean; draft: ProfileDraft; tab: ProfileTab; busy: boolean; highlights: ProfileHighlight[]; hasStory: boolean; unseenStory: boolean;
  /** This account also has a published executive profile, with a portrait of its own. */
  executive: boolean;
  /** The links of the "More" menu. */
  menu: ReactNode; onBack: () => void; onNotice: (text: string) => void;
  onBlock: () => void; onStory: () => void; onEdit: () => void; onSave: (event: FormEvent<HTMLFormElement>, look: LookDraft | null) => void | Promise<void>; onCancel: () => void; onFollow: () => void; onMessage: () => void;
  onTabChange: (tab: ProfileTab) => void; onHighlightOpen: (highlight: ProfileHighlight) => void; onFieldChange: (field: keyof ProfileDraft, value: string | boolean) => void;
}) {
  const name = account.name || account.handle;
  const saved: ProfileLook = account.look || { ...cleanChoices(null), picture: account.avatar ? { url: account.avatar, width: 0, height: 0, sizes: [] } : null, cover_picture: null };
  const [lookDraft, setLookDraft] = useState<LookDraft | null>(null);
  const [lookError, setLookError] = useState('');
  useEffect(() => { setLookDraft(null); setLookError(''); }, [editing, account.id]);
  const look = editing && lookDraft ? draftedLook(saved, lookDraft) : saved;
  // The circle shows the square that belongs to the picture, not the whole photo.
  return <div className={`${css.memberProfile} ${cinematicFonts}`}>
    <MemberBanner name={name} handle={account.handle} tagline={account.bio} look={look} circlePicture={editing && lookDraft?.picture ? lookDraft.picture.squareUrl : undefined}
      metrics={{ posts: Number(account.posts || 0), followers: Number(account.followers || 0), following: Number(account.following_count || 0), likes: account.likes }}
      story={hasStory ? { unseen: unseenStory, onOpen: onStory } : null}
      storyButton={<button type="button" className={css.profileAvatar} onClick={onStory} aria-label={`View @${account.handle}'s story`}><span className={`${css.ring} ${unseenStory ? '' : css.ringSeen}`}><span className={css.ringGap}><Avatar src={account.avatar} name={name} size={40} /></span></span><span>Story</span></button>}
      badge={isFounder(account.handle) ? <FounderBadge /> : null}
      detail={account.website && /^https?:\/\//i.test(account.website) ? <a className={css.profileWebsite} href={account.website} target="_blank" rel="noreferrer">{account.website.replace(/^https?:\/\//, '').replace(/\/$/, '')}</a> : null}
      tools={<ProfileTools name={name} menu={menu} onBack={onBack} onNotice={onNotice} />}
      actions={own ? <button type="button" className={`${banner.button} ${banner.primary}`} onClick={onEdit} aria-expanded={editing}>Edit profile</button>
        : account.blocked ? <button type="button" className={banner.button} onClick={onBlock} disabled={busy}>Unblock</button>
        : <VisitorActions following={Boolean(account.following)} requested={Boolean(account.follow_request_pending)} isPrivate={Boolean(account.private)} busy={busy} onFollow={onFollow} onMessage={onMessage} />} />
    <div className={css.memberBody}>
    {editing && own ? <form className={css.profileEdit} onSubmit={event => onSave(event, lookDraft)}>
      <label>Name<input value={draft.name} onChange={event => onFieldChange('name', event.target.value)} maxLength={80} required /></label>
      <label>Bio<textarea value={draft.bio} onChange={event => onFieldChange('bio', event.target.value)} maxLength={500} /></label>
      <label>Website<input value={draft.website} onChange={event => onFieldChange('website', event.target.value)} inputMode="url" maxLength={500} /></label>
      <label className={css.profileCheck}><input type="checkbox" checked={draft.private} onChange={event => onFieldChange('private', event.target.checked)} /> Private account</label>
      {/* Without the saved look, a change here would replace every choice with the first ones. */}
      {account.look ? <ProfileLookEditor saved={saved} draft={lookDraft || { choices: cleanChoices(saved) }} name={name} busy={busy} executive={executive}
        onChange={change => { setLookError(''); setLookDraft(current => change(current || { choices: cleanChoices(saved) })); }} onError={setLookError} />
        : <p className={css.yourStatsError} role="status">Your pictures and banner could not be loaded. Reload the page to change them.</p>}
      {lookError ? <p className={css.yourStatsError} role="alert">{lookError}</p> : null}
      <div className={css.profileActions}>
        <button type="submit" className={`${css.profileButton} ${css.profileButtonPrimary}`} disabled={busy}>Save profile</button>
        <button type="button" className={css.profileButton} onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form> : null}
    {own ? <YourStats account={account} /> : null}
    {highlights.length || own ? <nav className={css.highlights} aria-label="Story highlights">
      {own ? <Link className={css.highlight} href="/social?view=highlights"><span className={css.highlightCircle}><SocialIcon name="plus" /></span><span>New</span></Link> : null}
      {highlights.map(highlight => {
        const media = highlight.items[0] ? postMedia(highlight.items[0]).ids[0] : '';
        return <button key={highlight.id} type="button" className={css.highlight} onClick={() => onHighlightOpen(highlight)} disabled={!highlight.items.length}>
          <span className={css.highlightCircle}>{media ? <StoryMedia src={mediaUrl(media)} alt="" still /> : highlight.title.slice(0, 1).toUpperCase()}</span>
          <span>{highlight.title}</span>
        </button>;
      })}
    </nav> : null}
    <nav className={css.profileTabs} aria-label="Profile content">
      {profileTabs.filter(entry => own || entry.key !== 'saved').map(entry => <button type="button" key={entry.key} className={tab === entry.key ? css.profileTabActive : ''} onClick={() => onTabChange(entry.key)} aria-pressed={tab === entry.key} aria-label={entry.label} title={entry.label}><SocialIcon name={entry.icon} /></button>)}
    </nav>
    </div>
  </div>;
}

export function PostLightbox({ items, openId, onOpen, onClose, ...card }: Omit<PostCardProps, 'item' | 'onComments'> & { items: FeedItem[]; openId: number; onOpen: (id: number) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDivElement>(null);
  useDialog(dialog, onClose);
  const index = items.findIndex(entry => entry.id === openId);
  const item = items[index];
  const go = (step: number) => { const target = items[index + step]; if (target) onOpen(target.id); };
  const goRef = useRef(go);
  goRef.current = go;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, [tabindex="0"]')) return;
      if (event.key === 'ArrowLeft') goRef.current(-1);
      if (event.key === 'ArrowRight') goRef.current(1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  return <div className={css.lightbox} role="dialog" aria-modal="true" aria-label={item ? `Post from @${item.owner_handle || 'member'}` : 'Post'} tabIndex={-1} ref={dialog} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <button type="button" className={`${css.iconButton} ${css.lightboxBack}`} onClick={onClose} aria-label="Back"><SocialIcon name="left" /></button>
    <button type="button" className={`${css.iconButton} ${css.lightboxClose}`} onClick={onClose} aria-label="Close post"><SocialIcon name="close" /></button>
    {index > 0 ? <button type="button" className={`${css.lightboxNav} ${css.lightboxPrevious}`} onClick={() => go(-1)} aria-label="Previous post"><SocialIcon name="left" /></button> : null}
    {index + 1 < items.length ? <button type="button" className={`${css.lightboxNav} ${css.lightboxNext}`} onClick={() => go(1)} aria-label="Next post"><SocialIcon name="right" /></button> : null}
    {item ? <div className={css.lightboxPanel} key={item.id}>
      <div className={css.lightboxMedia}><PostMedia item={item} me={card.me} signInHref={card.signInHref} eager onLike={() => card.onAction(item, 'like', true)} onVote={choice => card.onVote(item, choice)} /></div>
      <PostCard {...card} item={item} detail hideMedia onComments={() => undefined} />
    </div> : null}
  </div>;
}
