'use client';

import { Fragment, type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSirSession } from '../_sir/session';
import { SiteFooter, SiteHeader, SiteNav } from '../_sir/SiteShell';
import LogoutButton from '../_sir/LogoutButton';
import { GridSkeleton, MediaGrid, PostCard, PostLightbox, PostSkeleton, ProfileHeader, StoriesTray, StoryViewer, groupStories, postNoun, type WelcomeAction } from './FeedParts';
import FollowSuggestions from './FollowSuggestions';
import { WelcomeEditor } from './WelcomePost';
import { CommentSheet } from './SocialComments';
import SocialComposer, { type ComposerMode, type ComposerResult } from './SocialComposer';
import ExecutiveProfile, { loadExecutive, type ExecutiveData } from './ExecutiveProfile';
import { SocialIcon, type SocialIconName } from './SocialIcons';
import SocialMessages from './SocialMessages';
import SocialReels from './SocialReels';
import { saveLook, type LookDraft } from './ProfileLookEditor';
import { Avatar, FounderBadge, isFounder, postHref, postMedia, profileHref, relativeTime, type FeedItem, type FeedPerson, type FeedProfile, type PostAction, type ProfileDraft, type ProfileHighlight, type ProfileTab, type StoryGroup } from './SocialShared';
import { SocialRequestError, api, post as send } from './socialApi';
import styles from './SocialWorkspace.module.css';
import css from './Feed.module.css';
import ReportDialog from '../_sir/ReportDialog';

type Notice = { id: number; kind: string; object_id: number; created: number; read: boolean; actor: FeedPerson };
type Circle = { id: number; owner: number; name: string; description?: string; members: number; visibility: string; joined?: boolean };
type Scheduled = { id: number; title?: string; body?: string; status: string; due: number };
type HighlightRow = { id: number; title: string; items: number; created: number };
type Page = { items: FeedItem[]; next?: number | null; private?: boolean };
/** The one post list on screen. `key` says which view it belongs to, so a list never shows under another view. */
type PostList = { key: string; items: FeedItem[]; next: number | null };

const tabs = [
  ['feed', 'Feed'], ['stories', 'Stories'], ['reels', 'Reels'], ['people', 'Search'], ['messages', 'Messages'],
  ['activity', 'Activity'], ['circles', 'Circles'], ['highlights', 'Highlights'], ['polls', 'Polls'], ['drafts', 'Drafts'],
  ['scheduling', 'Scheduling']
] as const;
const tabHref = (key: string) => key === 'messages' ? '/social/dm' : `/social?view=${key}`;

const noticeText: Record<string, string> = { like: 'liked your post', comment: 'commented on your post', repost: 'reposted your post', mention: 'mentioned you', message: 'sent you a message', follow: 'started following you', follow_request: 'asked to follow you', follow_accept: 'accepted your follow request', story_reply: 'replied to your story' };
const postNotices = ['like', 'comment', 'repost', 'mention', 'story_reply'];

function dateLabel(seconds?: number) { return seconds ? new Date(seconds * 1000).toLocaleString() : ''; }

export default function SocialWorkspace({ profileHandle, postId, inbox = false }: { profileHandle?: string; postId?: number; inbox?: boolean } = {}) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const session = useSirSession();
  const me = session.user;
  const asked = searchParams.get('view') || 'feed';
  const requested = asked === 'schedule' ? 'scheduling' : asked;
  const view: string = profileHandle ? 'profile' : postId ? 'post' : inbox ? 'messages' : tabs.some(([key]) => key === requested) ? requested : 'feed';
  const shareParam = Number(searchParams.get('share') || 0);
  const share = Number.isSafeInteger(shareParam) && shareParam > 0 ? shareParam : null;
  const here = profileHandle ? profileHref(profileHandle) : postId ? postHref(postId) : view === 'messages' ? `/social/dm${share ? `?share=${share}` : ''}` : `/social?view=${view}`;
  const signInHref = `/account?mode=login&returnTo=${encodeURIComponent(here)}`;
  const signIn = () => { window.location.href = signInHref; };

  const [list, setList] = useState<PostList>({ key: '', items: [], next: null });
  const [stories, setStories] = useState<FeedItem[]>([]);
  const [storiesReady, setStoriesReady] = useState(false);
  const [people, setPeople] = useState<FeedPerson[] | null>(null);
  const [notices, setNotices] = useState<Notice[] | null>(null);
  const [circles, setCircles] = useState<Circle[] | null>(null);
  const [drafts, setDrafts] = useState<FeedItem[] | null>(null);
  const [schedule, setSchedule] = useState<Scheduled[] | null>(null);
  const [highlights, setHighlights] = useState<HighlightRow[] | null>(null);
  const [account, setAccount] = useState<FeedProfile | null>(null);
  const [accountReady, setAccountReady] = useState(false);
  const [executive, setExecutive] = useState<ExecutiveData | null>(null);
  const [profileHighlights, setProfileHighlights] = useState<ProfileHighlight[]>([]);
  const [profileTab, setProfileTab] = useState<ProfileTab>('posts');
  const [profileEditing, setProfileEditing] = useState(false);
  const [profileDraft, setProfileDraft] = useState<ProfileDraft>({ name: '', bio: '', website: '', private: false });
  const [detail, setDetail] = useState<FeedItem | null>(null);
  const [detailReady, setDetailReady] = useState(false);
  const [exploreTab, setExploreTab] = useState<'posts' | 'accounts'>('posts');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [circleForm, setCircleForm] = useState({ name: '', description: '', visibility: 'public' });
  const [highlightTitle, setHighlightTitle] = useState('');
  const [selectedStories, setSelectedStories] = useState<number[]>([]);

  const [failure, setFailure] = useState('');
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);
  const [storyViewer, setStoryViewer] = useState<{ groups: StoryGroup[]; start: number } | null>(null);
  const [composer, setComposer] = useState<ComposerMode | null>(null);
  const [reporting, setReporting] = useState<FeedItem | null>(null);
  const [editingWelcome, setEditingWelcome] = useState<FeedItem | null>(null);
  const [commentsFor, setCommentsFor] = useState<number | null>(null);
  const [lightboxId, setLightboxId] = useState<number | null>(null);

  const accountPath = `/api/social/accounts/${encodeURIComponent(profileHandle || '')}`;
  // Which list this view shows, and where it is read from. Every address here is an existing endpoint.
  const listKey = view === 'profile' ? `profile:${profileHandle}:${profileTab}` : view === 'people' ? `people:${query}` : view;
  const listUrl = view === 'reels' ? '/api/social/reels'
    : view === 'profile' ? (profileTab === 'saved' ? '/api/social/feed?view=saved' : `${accountPath}/posts${profileTab === 'reels' ? '?format=reel' : ''}`)
    : view === 'people' ? `/api/social/feed?view=all${query ? `&q=${encodeURIComponent(query)}` : ''}`
    : view === 'feed' ? '/api/social/feed?view=all&welcome=1' : view === 'polls' ? '/api/social/feed?view=all' : '';
  const listReady = list.key === listKey;
  const items = listReady ? list.items : [];
  const latestKey = useRef(listKey);
  latestKey.current = listKey;

  const loadList = async () => {
    if (view === 'profile' && profileTab === 'replays') return; // The executive profile reads the replay library itself.
    const page: Page = view === 'profile' && profileTab === 'picks' ? { items: (await loadExecutive(accountPath))?.executive.collection.items || [] } : await api<Page>(listUrl);
    if (latestKey.current === listKey) setList({ key: listKey, items: page.items || [], next: page.next || null });
  };
  const loadStories = async () => { const result = await api<Page>('/api/social/stories'); setStories(result.items || []); setStoriesReady(true); };

  /** Runs a view's reads; a result that arrives after the visitor has moved on is dropped. */
  const attempt = async (work: () => Promise<unknown>) => {
    const key = latestKey.current;
    setFailure('');
    try { await work(); } catch (cause) {
      if (latestKey.current !== key) return;
      const status = cause instanceof SocialRequestError ? cause.status : 0;
      setFailure(`${status ? `Request failed (${status})` : 'Network request failed'}: ${cause instanceof Error ? cause.message : 'Social is unavailable.'}`);
    }
  };

  const loadView = () => attempt(async () => {
    if (view === 'feed') await Promise.all([loadList(), loadStories()]);
    if (view === 'reels' || view === 'polls') await loadList();
    if (view === 'stories') await loadStories();
    if (view === 'highlights') { const [rows] = await Promise.all([api<{ items: HighlightRow[] }>('/api/social/highlights'), loadStories()]); setHighlights(rows.items || []); }
    if (view === 'activity') setNotices((await api<{ items: Notice[] }>('/api/social/notices')).items || []);
    if (view === 'circles') setCircles((await api<{ items: Circle[] }>('/api/social/circles')).items || []);
    if (view === 'drafts') setDrafts((await api<Page>('/api/social/drafts')).items || []);
    if (view === 'scheduling') setSchedule((await api<{ items: Scheduled[] }>('/api/social/schedule')).items || []);
    if (view === 'post' && postId) {
      try { setDetail(await api<FeedItem>(`/api/social/posts/${postId}`)); } catch (cause) { if (!(cause instanceof SocialRequestError) || cause.status !== 404) throw cause; setDetail(null); }
      setDetailReady(true);
    }
    if (view === 'profile') {
      let card: FeedProfile;
      const special = loadExecutive(accountPath);
      try { card = await api<FeedProfile>(accountPath); } catch (cause) { if (!(cause instanceof SocialRequestError) || cause.status !== 404) throw cause; setAccount(null); setAccountReady(true); return; }
      setExecutive(await special);
      setAccount(card); setAccountReady(true);
      setProfileDraft({ name: card.name || '', bio: card.bio || '', website: card.website || '', private: Boolean(card.private) });
      const [, rows] = await Promise.all([loadStories(), api<{ items: { id: number }[] }>(`/api/social/highlights?owner=${card.id}`)]);
      const details = await Promise.all((rows.items || []).map(row => api<ProfileHighlight>(`/api/social/highlights/${row.id}`).catch(() => null)));
      setProfileHighlights(details.filter((entry): entry is ProfileHighlight => Boolean(entry)).map(entry => ({ id: entry.id, title: entry.title, items: entry.items || [] })));
    }
  });

  const loadExplore = async () => {
    if (exploreTab === 'posts') { if (list.key !== listKey) await loadList(); return; }
    setPeople(null);
    const result = await api<{ items: FeedPerson[] }>(`/api/social/accounts?q=${encodeURIComponent(query)}`);
    setPeople(result.items || []);
  };

  useEffect(() => { setError(''); setCommentsFor(null); setLightboxId(null); void loadView(); }, [view]); // eslint-disable-line react-hooks/exhaustive-deps
  // Changing a profile tab or a search reads only that list, not the whole page again.
  useEffect(() => {
    if (view === 'profile') void attempt(loadList);
    if (view === 'people') void attempt(loadExplore);
  }, [view, profileTab, exploreTab, query]); // eslint-disable-line react-hooks/exhaustive-deps

  // Older bookmarks and links use ?view=messages; the inbox now has its own address.
  useEffect(() => {
    if (view !== 'messages' || inbox) return;
    const params = new URLSearchParams(searchParams.toString());
    params.delete('view');
    router.replace(`/social/dm${params.size ? `?${params}` : ''}`);
  }, [view]); // eslint-disable-line react-hooks/exhaustive-deps

  // Links that ask for the composer (?compose=1, such as Discover's Create sign): open it, then drop the flag from the URL.
  const composeRequested = searchParams.get('compose') === '1';
  useEffect(() => {
    if (!composeRequested || session.status === 'loading') return;
    if (me) setComposer('post'); else { signIn(); return; }
    router.replace('/social?view=feed', { scroll: false });
  }, [composeRequested, session.status]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(''), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Older posts load as the end of the list comes near.
  const loadingMore = useRef(false);
  const loadMore = async () => {
    if (loadingMore.current || !listReady || !list.next) return;
    loadingMore.current = true;
    try {
      const page = await api<Page>(`${listUrl}${listUrl.includes('?') ? '&' : '?'}before=${list.next}`);
      setList(current => current.key === listKey ? { ...current, items: [...current.items, ...(page.items || []).filter(item => !current.items.some(entry => entry.id === item.id))], next: page.next || null } : current);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'More posts could not load.'); setList(current => current.key === listKey ? { ...current, next: null } : current); }
    finally { loadingMore.current = false; }
  };
  const more = listReady && list.next ? <MoreSentinel key={`${listKey}:${list.next}`} onVisible={() => void loadMore()} /> : null;

  const run = async (work: () => Promise<void>, success?: string) => {
    setBusy(true); setError('');
    try { await work(); if (success) setToast(success); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Action failed.'); } finally { setBusy(false); }
  };

  const patchItem = (id: number, patch: (item: FeedItem) => FeedItem) => {
    const apply = (entries: FeedItem[]) => entries.map(entry => entry.id === id ? patch(entry) : entry);
    setList(current => ({ ...current, items: apply(current.items) }));
    setStories(apply);
    setDetail(current => current?.id === id ? patch(current) : current);
  };
  // Likes, saves and reposts update the card straight away and are undone if the server refuses.
  const onAction: PostAction = (item, kind, desired) => {
    if (!me) { signIn(); return; }
    const flag = kind === 'like' ? 'liked' : kind === 'save' ? 'saved' : 'reposted';
    const count = kind === 'like' ? 'likes' : kind === 'repost' ? 'reposts' : null;
    const next = desired ?? !item[flag];
    if (Boolean(item[flag]) === next) return;
    const apply = (value: boolean) => patchItem(item.id, current => Boolean(current[flag]) === value ? current : { ...current, [flag]: value, ...(count ? { [count]: Math.max(0, Number(current[count] || 0) + (value ? 1 : -1)) } : {}) });
    apply(next);
    send(`/api/records/${item.id}/action`, { kind, active: next }).catch(cause => { apply(!next); setError(cause instanceof Error ? cause.message : 'Action failed.'); });
  };
  const onVote = (item: FeedItem, choice: number) => run(async () => {
    const result = await send(`/api/social/polls/${item.id}/vote`, { choice });
    patchItem(item.id, current => ({ ...current, social: { ...current.social, options: result.options, votes: result.votes, my_vote: result.my_vote } }));
  }, 'Vote recorded.');
  const onPosted = (item: FeedItem) => patchItem(item.id, current => ({ ...current, comments: Number(current.comments || 0) + 1 }));
  const onShare = (item: FeedItem) => { if (me) router.push(`/social/dm?share=${item.id}`); else signIn(); };
  const onReport = (item: FeedItem) => { if (me) setReporting(item); else signIn(); };
  const forget = (id: number) => {
    const without = <T extends { id: number }>(entries: T[]) => entries.filter(entry => entry.id !== id);
    setLightboxId(null); setStoryViewer(null); setCommentsFor(null);
    setList(current => ({ ...current, items: without(current.items) }));
    setStories(without);
    setDrafts(current => current && without(current));
    setSchedule(current => current && without(current));
    setProfileHighlights(current => current.map(entry => ({ ...entry, items: without(entry.items) })));
  };
  // Every kind of post, draft and scheduled post is deleted the same way. The server lets only its owner do it.
  const deletePost = (id: number, noun: string) => {
    if (!window.confirm(`Delete this ${noun}? ${noun === 'draft' || noun === 'scheduled post' ? '' : 'It disappears for everyone, with its likes and comments. '}This can't be undone.`)) return;
    void run(async () => {
      await api(`/api/records/${id}`, { method: 'DELETE' });
      forget(id);
      if (view === 'post' && me) router.replace(profileHref(me.handle));
      // The profile's own counts and picks change with it.
      if (view === 'profile') { void api<FeedProfile>(accountPath).then(setAccount).catch(() => undefined); void loadExecutive(accountPath).then(setExecutive).catch(() => undefined); }
    }, `${noun[0].toUpperCase()}${noun.slice(1)} deleted.`);
  };
  const onDelete = (item: FeedItem) => deletePost(item.id, postNoun(item));
  // Blocking takes everything of theirs off the screen at once; the server leaves it out of every later read.
  const onBlock = (person: { id: number; handle: string }) => {
    if (!me) { signIn(); return; }
    if (!window.confirm(`Block @${person.handle}? You won't see each other's posts, comments, messages or live chat, and you will stop following each other. You can unblock them in Settings.`)) return;
    void run(async () => {
      await send(`/api/social/accounts/${person.id}/block`, { active: true });
      const without = (entries: FeedItem[]) => entries.filter(entry => entry.owner !== person.id);
      setLightboxId(null); setStoryViewer(null); setCommentsFor(null);
      setList(current => ({ ...current, items: without(current.items) }));
      setStories(without);
      setDetail(current => current?.owner === person.id ? null : current);
      setPeople(current => current && current.filter(entry => entry.id !== person.id));
      setAccount(current => current?.id === person.id ? { ...current, blocked: true, following: false, follow_request_pending: false, can_view: false } : current);
    }, `@${person.handle} is blocked.`);
  };
  const toggleProfileBlock = () => {
    if (!account) return;
    if (!account.blocked) { onBlock(account); return; }
    void run(async () => { await send(`/api/social/accounts/${account.id}/block`, { active: false }); await loadView(); await loadList(); }, `@${account.handle} is unblocked.`);
  };
  const onWelcome: WelcomeAction = (item, action) => {
    if (action === 'edit') { setEditingWelcome(item); return; }
    void run(async () => { await send('/api/social/welcome', { id: item.id, pinned: action === 'pin' }); setLightboxId(null); await loadView(); if (view === 'profile') await loadList(); }, action === 'pin' ? 'Welcome post pinned.' : 'Welcome post unpinned.');
  };
  const card = { me, signInHref, onAction, onVote, onShare, onPosted, onDelete, onReport, onBlock, onWelcome, onComments: (item: FeedItem) => setCommentsFor(item.id) };

  const follow = (person: FeedPerson) => {
    if (!me) { signIn(); return; }
    void run(async () => {
      const result = await send<{ following: boolean; requested: boolean }>(`/api/social/accounts/${person.id}/follow`, { active: !person.following && !person.follow_request_pending });
      const patch = { following: result.following, follow_request_pending: result.requested };
      setPeople(current => current && current.map(entry => entry.id === person.id ? { ...entry, ...patch } : entry));
      setAccount(current => current?.id === person.id ? { ...current, ...patch, followers: Math.max(0, Number(current.followers || 0) + Number(Boolean(result.following)) - Number(Boolean(person.following))) } : current);
    });
  };
  // An executive profile counts its followers its own way, so they are read again after a follow.
  const followingNow = account?.following;
  const followingBefore = useRef(followingNow);
  useEffect(() => {
    const changed = followingBefore.current !== undefined && followingBefore.current !== followingNow;
    followingBefore.current = followingNow;
    if (changed && executive) void loadExecutive(accountPath).then(setExecutive);
  }, [followingNow]); // eslint-disable-line react-hooks/exhaustive-deps
  const message = (person: FeedPerson) => { if (me) router.push(`/social/dm?to=${encodeURIComponent(person.handle)}`); else signIn(); };

  const storyGroups = useMemo(() => groupStories(stories), [stories]);
  const myStories = storyGroups.find(group => group.owner === me?.id) || null;
  const otherStories = storyGroups.filter(group => group.owner !== me?.id);
  const accountStories = storyGroups.filter(group => group.owner === account?.id);
  // The viewer keeps the order it opened with, so marking Stories seen does not reshuffle accounts mid-swipe.
  const openStories = (group: StoryGroup) => {
    const groups = myStories ? [myStories, ...otherStories] : otherStories;
    setStoryViewer({ groups, start: Math.max(0, groups.findIndex(entry => entry.owner === group.owner)) });
  };
  const openHighlight = (highlight: ProfileHighlight) => {
    if (!account) return;
    setStoryViewer({ groups: groupStories(highlight.items.map(item => ({ ...item, viewed: true, owner: account.id, owner_handle: account.handle, owner_name: account.name, owner_avatar: account.avatar }))), start: 0 });
  };
  const markStorySeen = (story: FeedItem) => {
    if (story.viewed) return;
    setStories(current => current.map(item => item.id === story.id ? { ...item, viewed: true } : item));
    if (me) void send(`/api/social/stories/${story.id}/view`).catch(() => undefined);
  };

  const create = (mode: ComposerMode = 'post') => { if (me) setComposer(mode); else signIn(); };
  const created = ({ kind, item }: ComposerResult) => {
    setComposer(null);
    setToast(kind === 'draft' ? 'Draft saved.' : kind === 'scheduled' ? 'Scheduled.' : kind === 'story' ? 'Your story is live.' : 'Published.');
    if (kind === 'story') void loadStories().catch(() => undefined);
    if (kind === 'draft' && view === 'drafts') void loadView();
    if (kind === 'scheduled' && view === 'scheduling') void loadView();
    if (kind !== 'published' || !item) return;
    const format = postMedia(item).format;
    const belongs = view === 'feed' || (view === 'people' && !query) || (view === 'reels' && format === 'reel') || (view === 'polls' && format === 'poll') || (view === 'profile' && account?.id === item.owner && (profileTab === 'posts' || (profileTab === 'reels' && format === 'reel')));
    if (belongs) setList(current => ({ ...current, items: [item, ...current.items] }));
    setAccount(current => current?.id === item.owner ? { ...current, posts: Number(current.posts || 0) + 1 } : current);
    if (view === 'feed') window.scrollTo({ top: 0 });
  };
  const resetDraft = () => { if (account) setProfileDraft({ name: account.name || '', bio: account.bio || '', website: account.website || '', private: Boolean(account.private) }); };
  const saveProfile = (event: FormEvent<HTMLFormElement>, look: LookDraft | null) => {
    event.preventDefault();
    return run(async () => {
      // Photos first: if one fails, the form stays open with everything still in it.
      const saved = look ? await saveLook(look) : null;
      await send('/api/social/profile', profileDraft, 'PUT');
      setAccount(current => current ? { ...current, ...saved, ...profileDraft, name: profileDraft.name.trim(), bio: profileDraft.bio.trim(), website: profileDraft.website.trim() } : current);
      setProfileEditing(false);
    }, 'Profile saved.');
  };

  const empty = (text: string) => <div className={css.empty}>{text}</div>;
  const loading = <p className={css.status} role="status">Loading…</p>;
  const retry = failure ? <div className={styles.error} role="alert"><div>{failure}</div><button type="button" className={`${styles.button} ${styles.buttonSmall} ${styles.buttonGhost}`} onClick={() => { void loadView(); if (view === 'profile') void attempt(loadList); if (view === 'people') void attempt(loadExplore); }}>Try again</button></div> : null;
  const tray = <StoriesTray me={me} mine={myStories} groups={otherStories} ready={storiesReady} onOpen={openStories} onAdd={() => create('story')} />;
  const mediaItems = items.filter(item => { const media = postMedia(item); return media.ids.length && media.format !== 'audio'; });
  const gridItems = view === 'people' && mediaItems.length ? mediaItems : items;
  const grid = (label: string, none: string) => !listReady ? (failure ? null : <GridSkeleton />) : gridItems.length ? <><MediaGrid items={gridItems} label={label} onOpen={item => setLightboxId(item.id)} />{more}</> : empty(none);

  // Phones hide the site header, so what only its menu reached opens from this one.
  const menuLinks = <>
    {tabs.filter(([key]) => !['feed', 'reels', 'people'].includes(key)).map(([key, label]) => <Link key={key} href={tabHref(key)} aria-current={view === key ? 'page' : undefined}>{label}</Link>)}
    <Link href="/">SIR. NETWORK home</Link>
    <Link href="/account?mode=settings">Settings</Link>
    {me ? <LogoutButton /> : <a href={signInHref}>Sign in</a>}
  </>;
  const phoneMenu = <details className={css.phoneMenu}>
    <summary className={css.iconButton} aria-label="More of SIR Social"><SocialIcon name="more" /></summary>
    <div className={css.phoneMenuPanel} onClick={event => { if ((event.target as HTMLElement).closest('a')) event.currentTarget.closest('details')?.removeAttribute('open'); }}>
      {menuLinks}
    </div>
  </details>;
  const goBack = () => { if (window.history.length > 1) router.back(); else router.push('/social?view=feed'); };
  const ownProfile = view === 'profile' && Boolean(account) && account?.id === me?.id;
  // The standard profile is shown while its name, bio and privacy are being edited: that form is part of it.
  const cinematic = view === 'profile' && Boolean(executive && account && !account.blocked && account.can_view !== false && !(ownProfile && profileEditing));
  // Every profile has the cinematic banner, with its own way back and menu.
  const banner = view === 'profile' && Boolean(account);
  const barTitle = view === 'profile' ? profileHandle : view === 'post' ? 'Post' : view === 'scheduling' ? 'Scheduled' : tabs.find(([key]) => key === view)?.[1];
  // The feed has its own bar; Reels, search and messages start with their own first row.
  const phoneBar = banner || ['feed', 'reels', 'people', 'messages'].includes(view) ? null : <div className={`${css.feedBar} ${css.phoneOnly}`}>
    {ownProfile ? null : <button type="button" className={css.iconButton} onClick={goBack} aria-label="Back"><SocialIcon name="left" /></button>}
    <strong>{barTitle}</strong>{phoneMenu}
  </div>;

  const content = (() => {
    if (view === 'feed') return <div className={css.column}>
      <h1 className={css.srOnly}>SIR Social feed</h1>
      <div className={css.feedBar}><Link className={`${css.iconButton} ${css.phoneOnly}`} href="/" aria-label="Back to SIR. NETWORK"><SocialIcon name="left" /></Link><strong>SIR Social</strong><Link className={css.iconButton} href="/social?view=activity" aria-label="Activity"><SocialIcon name="activity" /></Link><Link className={css.iconButton} href="/social/dm" aria-label="Direct messages"><SocialIcon name="share" /></Link>{phoneMenu}</div>
      {tray}
      {retry}
      {!listReady ? (failure ? null : <><PostSkeleton /><PostSkeleton /></>) : items.length ? items.map((item, index) => <Fragment key={item.id}><PostCard item={item} eager={index < 2} {...card} />{me && index === Math.min(1, items.length - 1) ? <FollowSuggestions me={me} /> : null}</Fragment>) : <>{empty('Your feed is empty. Create the first post.')}{me ? <FollowSuggestions me={me} /> : null}</>}
      {more}
    </div>;
    if (view === 'reels') return <div className={css.reels} tabIndex={0} role="region" aria-label="Reels">
      <h1 className={css.reelsTitle}>Reels</h1>
      {!listReady ? <div className={css.reelsEmpty}>{retry || loading}</div> : items.length ? <SocialReels items={items} me={me} signInHref={signInHref} onAction={onAction} onShare={onShare} onDelete={onDelete} onReport={onReport} onBlock={onBlock} onComments={card.onComments} /> : <div className={css.reelsEmpty}><p>No Reels yet.</p><button type="button" className={`${css.profileButton} ${css.profileButtonPrimary}`} onClick={() => create('reel')}>Create a Reel</button></div>}
      {more}
    </div>;
    if (view === 'people') return <div className={css.wide}>
      <h1 className={css.srOnly}>Search and explore</h1>
      <form className={css.searchBar} role="search" onSubmit={event => { event.preventDefault(); setQuery(search.trim()); if (search.trim()) setExploreTab('accounts'); }}>
        <SocialIcon name="search" /><input type="search" value={search} onChange={event => { setSearch(event.target.value); if (!event.target.value) setQuery(''); }} placeholder="Search" aria-label="Search accounts and posts" enterKeyHint="search" />
      </form>
      <div className={css.exploreTabs} role="group" aria-label="Results">{(['posts', 'accounts'] as const).map(key => <button type="button" key={key} aria-pressed={exploreTab === key} onClick={() => setExploreTab(key)}>{key === 'posts' ? 'Posts' : 'Accounts'}</button>)}</div>
      {retry}
      {exploreTab === 'posts' ? grid('Explore posts', query ? `No posts match “${query}”.` : 'Nothing to explore yet.') : !people ? (failure ? null : loading) : people.length ? <ul className={css.people}>{people.map(person => <li key={person.id}>
        <Link href={profileHref(person.handle)} className={css.person}><Avatar src={person.avatar} name={person.name} size={48} /><span><strong>{person.handle}{isFounder(person.handle) ? <FounderBadge /> : null}</strong><span>{person.name}</span></span></Link>
        {person.id !== me?.id ? <button type="button" className={`${css.profileButton} ${person.following || person.follow_request_pending ? '' : css.profileButtonPrimary}`} disabled={busy} onClick={() => follow(person)} aria-label={`${person.following ? 'Following' : person.follow_request_pending ? 'Requested' : 'Follow'} ${person.handle}`}>{person.following ? 'Following' : person.follow_request_pending ? 'Requested' : person.private ? 'Request' : 'Follow'}</button> : null}
      </li>)}</ul> : empty('No accounts match this search.')}
    </div>;
    if (view === 'messages') return me ? <SocialMessages me={me} recipient={(searchParams.get('to') || '').trim()} share={share} onNotice={setToast} /> : session.status === 'loading' ? loading : <div className={css.empty}><span>Sign in to read and send messages.</span><a className={`${css.profileButton} ${css.profileButtonPrimary}`} href={signInHref}>Sign in</a></div>;
    if (cinematic && executive && account) return <>
      {retry}
      <ExecutiveProfile data={executive} account={account} own={ownProfile} signedIn={Boolean(me)} busy={busy} tab={profileTab} onTab={setProfileTab} onBack={goBack} onFollow={() => follow(account)} onMessage={() => message(account)} onSignIn={signIn} onNotice={setToast}
        menu={<>
          {accountStories.length ? <button type="button" onClick={() => setStoryViewer({ groups: accountStories, start: 0 })}>View story</button> : null}
          {profileHighlights.filter(highlight => highlight.items.length).map(highlight => <button type="button" key={highlight.id} onClick={() => openHighlight(highlight)}>Highlight: {highlight.title}</button>)}
          {account.website && /^https?:\/\//i.test(account.website) ? <a href={account.website} target="_blank" rel="noreferrer">Website</a> : null}
          {ownProfile ? <><button type="button" onClick={() => { resetDraft(); setProfileTab('posts'); setProfileEditing(true); }}>Name, bio and privacy</button><button type="button" onClick={() => setProfileTab('saved')}>Saved posts</button></>
            : <button type="button" onClick={toggleProfileBlock}>Block @{account.handle}</button>}
          <hr />
          {menuLinks}
        </>}
        grid={grid(`${profileTab} from @${account.handle}`, profileTab === 'saved' ? 'No saved posts yet.' : profileTab === 'reels' ? 'No clips yet.' : profileTab === 'picks' ? 'Nothing here yet.' : 'No posts yet.')} />
    </>;
    if (view === 'profile') return <div className={banner ? undefined : css.wide}>
      {retry}
      {!accountReady ? (failure ? null : loading) : !account ? empty("This profile isn't available.") : <>
        <ProfileHeader account={account} own={Boolean(account.is_me || account.id === me?.id)} executive={Boolean(executive)} onBack={goBack} onNotice={setToast} menu={<>{ownProfile || account.blocked ? null : <><button type="button" onClick={toggleProfileBlock}>Block @{account.handle}</button><hr /></>}{menuLinks}</>} editing={profileEditing} draft={profileDraft} tab={profileTab} busy={busy} highlights={profileHighlights}
          hasStory={accountStories.length > 0} unseenStory={accountStories.some(group => group.unseen)} onStory={() => setStoryViewer({ groups: accountStories, start: 0 })}
          onEdit={() => { resetDraft(); setProfileEditing(value => !value); }} onSave={saveProfile} onCancel={() => { resetDraft(); setProfileEditing(false); }}
          onBlock={toggleProfileBlock} onFollow={() => follow(account)} onMessage={() => message(account)} onTabChange={setProfileTab} onHighlightOpen={openHighlight} onFieldChange={(field, value) => setProfileDraft(current => ({ ...current, [field]: value }))} />
        {account.blocked ? empty(`You blocked @${account.handle}. Unblock them to see their posts.`) : account.can_view === false ? empty('This account is private. Follow it to see its posts.') : grid(`${profileTab} from @${account.handle}`, profileTab === 'saved' ? 'No saved posts yet.' : profileTab === 'reels' ? 'No Reels yet.' : 'No posts yet.')}
      </>}
    </div>;
    if (view === 'post') return <div className={css.column}>
      <h1 className={css.srOnly}>Post</h1>
      {retry}
      {!detailReady ? (failure ? null : <PostSkeleton />) : detail ? <PostCard item={detail} detail eager {...card} /> : empty("This post isn't available. It may have been removed, or only some members can see it.")}
    </div>;
    if (view === 'stories') return <div className={css.column}><h1 className={css.viewTitle}>Stories</h1>{retry}{tray}{storiesReady && !stories.length ? empty('No active Stories. Stories last 24 hours.') : null}</div>;
    if (view === 'polls') {
      const polls = items.filter(item => postMedia(item).format === 'poll');
      return <div className={css.column}><div className={css.viewHead}><h1 className={css.viewTitle}>Polls</h1><button type="button" className={css.textButton} onClick={() => create('poll')}>New poll</button></div>{retry}{!listReady ? (failure ? null : <PostSkeleton />) : polls.length ? polls.map(item => <PostCard key={item.id} item={item} {...card} />) : empty('No polls in the latest posts.')}{listReady && list.next ? <button type="button" className={css.profileButton} onClick={() => void loadMore()}>Look further back</button> : null}</div>;
    }
    if (view === 'activity') return <div className={css.column}><div className={css.viewHead}><h1 className={css.viewTitle}>Activity</h1>{notices?.some(notice => !notice.read) ? <button type="button" className={css.textButton} onClick={() => void run(async () => { await send('/api/social/notices/read'); setNotices(current => current && current.map(notice => ({ ...notice, read: true }))); }, 'Activity marked read.')}>Mark all read</button> : null}</div>{retry}
      {!notices ? (failure ? null : loading) : notices.length ? <ul className={css.people}>{notices.map(notice => <li key={notice.id} className={notice.read ? '' : css.noticeNew}>
        <Link className={css.person} href={postNotices.includes(notice.kind) ? postHref(notice.object_id) : notice.kind === 'message' ? `/social/dm?to=${encodeURIComponent(notice.actor.handle)}` : profileHref(notice.actor.handle)}><Avatar src={notice.actor.avatar} name={notice.actor.name} size={44} /><span className={css.noticeText}><strong>{notice.actor.handle}</strong> {noticeText[notice.kind] || notice.kind.replaceAll('_', ' ')} <time>{relativeTime(notice.created)}</time></span></Link>
      </li>)}</ul> : empty('Likes, comments, follows, mentions and messages will appear here.')}</div>;
    if (view === 'circles') return <div className={styles.layout}><section className={styles.main}><h1 className={css.viewTitle}>Circles</h1>{retry}<div className={styles.circleList}>{!circles ? (failure ? null : loading) : circles.length ? circles.map(circle => <div className={styles.circle} key={circle.id}><div className={styles.split}><h3>{circle.name}</h3>{!circle.joined ? <button type="button" className={`${styles.button} ${styles.buttonSmall} ${styles.buttonLime}`} onClick={() => void run(async () => { await send(`/api/social/circles/${circle.id}/join`); await loadView(); }, 'Joined circle.')}>Join</button> : circle.owner !== me?.id && <button type="button" className={`${styles.button} ${styles.buttonSmall} ${styles.buttonGhost}`} onClick={() => void run(async () => { await send(`/api/social/circles/${circle.id}/leave`); await loadView(); }, 'Left circle.')}>Leave</button>}</div><p>{circle.description || 'No description.'}</p><small>{circle.members} members · {circle.visibility}</small></div>) : empty('No circles are available yet.')}</div></section>
      <aside className={styles.side}><form className={`${styles.panel} ${styles.form}`} onSubmit={event => { event.preventDefault(); void run(async () => { await send('/api/social/circles', circleForm); setCircleForm({ name: '', description: '', visibility: 'public' }); await loadView(); }, 'Circle created.'); }}><div className={styles.eyebrow}>CREATE A CIRCLE</div><label className={styles.field}>Name<input value={circleForm.name} onChange={event => setCircleForm({ ...circleForm, name: event.target.value })} required /></label><label className={styles.field}>Description<textarea value={circleForm.description} onChange={event => setCircleForm({ ...circleForm, description: event.target.value })} /></label><label className={styles.field}>Visibility<select value={circleForm.visibility} onChange={event => setCircleForm({ ...circleForm, visibility: event.target.value })}><option value="public">Public</option><option value="private">Private</option></select></label><button className={`${styles.button} ${styles.buttonLime}`} disabled={busy}>Create circle</button></form></aside></div>;
    if (view === 'highlights') return <div className={styles.layout}><section className={styles.main}><h1 className={css.viewTitle}>Highlights</h1>{retry}<div className={styles.circleList}>{!highlights ? (failure ? null : loading) : highlights.length ? highlights.map(item => <div className={styles.circle} key={item.id}><h3>{item.title}</h3><small>{item.items} Stories · {dateLabel(item.created)}</small></div>) : empty('No highlights yet. Create one from your Stories.')}</div></section>
      <aside className={styles.side}><form className={`${styles.panel} ${styles.form}`} onSubmit={event => { event.preventDefault(); void run(async () => { await send('/api/social/highlights', { title: highlightTitle, story_ids: selectedStories }); setHighlightTitle(''); setSelectedStories([]); await loadView(); }, 'Highlight saved.'); }}><div className={styles.eyebrow}>NEW HIGHLIGHT</div><label className={styles.field}>Title<input value={highlightTitle} onChange={event => setHighlightTitle(event.target.value)} required /></label><p className={styles.muted}>Choose from your active Stories.</p>{(myStories?.stories || []).map(story => <label className={styles.row} key={story.id}><input type="checkbox" checked={selectedStories.includes(story.id)} onChange={event => setSelectedStories(event.target.checked ? [...selectedStories, story.id] : selectedStories.filter(id => id !== story.id))} />{story.title || story.body?.slice(0, 40) || `Story from ${dateLabel(story.created)}`}</label>)}<button className={`${styles.button} ${styles.buttonLime}`} disabled={busy || !selectedStories.length}>Create highlight</button></form></aside></div>;
    if (view === 'drafts') return <div className={css.column}><h1 className={css.viewTitle}>Drafts</h1>{retry}{!drafts ? (failure ? null : loading) : drafts.length ? drafts.map(draft => <div className={styles.circle} key={draft.id}><div className={styles.split}><h3>{draft.title || 'Untitled draft'}</h3><span className={styles.eyebrow}>{String(draft.extra?.format || 'text')}</span></div><p>{draft.body || 'Empty draft.'}</p><div className={styles.split}><small>Saved {dateLabel(draft.updated || draft.created)}</small><button type="button" className={css.textButton} disabled={busy} onClick={() => deletePost(draft.id, 'draft')} aria-label={`Delete draft: ${draft.title || 'Untitled draft'}`}>Delete</button></div></div>) : empty('No drafts yet. Save one from Create to finish it later.')}</div>;
    if (view === 'scheduling') return <div className={css.column}><h1 className={css.viewTitle}>Scheduled</h1>{retry}{!schedule ? (failure ? null : loading) : schedule.length ? schedule.map(item => <div className={styles.circle} key={item.id}><div className={styles.split}><h3>{item.title || 'Untitled'}</h3><span>{item.status}</span></div><p>{item.body || 'No caption.'}</p><div className={styles.split}><small>{dateLabel(item.due)}</small><button type="button" className={css.textButton} disabled={busy} onClick={() => deletePost(item.id, item.status === 'pending' ? 'scheduled post' : 'post')} aria-label={`Delete: ${item.title || 'Untitled'}`}>Delete</button></div></div>) : empty('No scheduled posts. Choose “Publish later” in Create.')}</div>;
    return null;
  })();

  const commentItem = commentsFor === null ? undefined : items.find(item => item.id === commentsFor);
  const bar: Array<{ view: string; label: string; icon: SocialIconName; href?: string }> = [
    { view: 'feed', label: 'Home', icon: 'home', href: '/social?view=feed' },
    { view: 'people', label: 'Search and explore', icon: 'search', href: '/social?view=people' },
    { view: 'create', label: 'Create a post, Reel or story', icon: 'create' },
    { view: 'reels', label: 'Reels', icon: 'reels', href: '/social?view=reels' },
    { view: 'own', label: 'Profile', icon: 'profile', href: '/social/profile' }
  ];
  const activeBar = view === 'profile' && account && account.id === me?.id ? 'own' : view;

  return <div className={`${styles.app} ${view === 'reels' ? styles.appReels : view === 'messages' ? styles.appMessages : banner ? `${styles.appBanner} ${cinematic ? styles.appCinematic : ''}` : ''}`}>
    <div className={styles.siteChrome}><SiteHeader session={session} returnTo={here} flush accountInMenu menuLabel="Social modules" menuItems={tabs.map(([key, label]) => ({ href: tabHref(key), label, active: view === key }))} /></div>
    <main className={styles.page} id="main" tabIndex={-1}>
      {phoneBar}
      {error ? <div className={styles.error} role="alert"><div>{error}</div><button type="button" className={css.textButton} onClick={() => setError('')}>Dismiss</button></div> : null}
      {content}
      {view === 'reels' || view === 'messages' ? null : <div className={styles.siteChrome}><SiteFooter /></div>}
    </main>
    <nav className={styles.moduleBar} aria-label="SIR Social navigation">{bar.map(item => item.href
      ? <Link key={item.view} href={item.href} aria-label={item.label} title={item.label} aria-current={activeBar === item.view ? 'page' : undefined}><SocialIcon name={item.icon} /></Link>
      : <button key={item.view} type="button" aria-label={item.label} title={item.label} onClick={() => create(view === 'reels' ? 'reel' : 'post')}><SocialIcon name={item.icon} /></button>)}</nav>
    <div className={cinematic ? undefined : styles.siteChrome}><SiteNav active="social" session={session} returnTo={here} /></div>
    <div className={styles.toast} role="status">{toast ? <span>{toast}</span> : null}</div>
    {lightboxId !== null ? <PostLightbox items={gridItems} openId={lightboxId} onOpen={setLightboxId} onClose={() => setLightboxId(null)} me={me} signInHref={signInHref} onAction={onAction} onVote={onVote} onShare={onShare} onPosted={onPosted} onDelete={onDelete} onReport={onReport} onBlock={onBlock} onWelcome={onWelcome} /> : null}
    {editingWelcome ? <WelcomeEditor item={editingWelcome} onClose={() => setEditingWelcome(null)} onSaved={change => { patchItem(editingWelcome.id, current => ({ ...current, ...change })); setEditingWelcome(null); setToast('Post saved.'); }} /> : null}
    {commentItem ? <CommentSheet key={commentItem.id} item={commentItem} me={me} signInHref={signInHref} onPosted={onPosted} onClose={() => setCommentsFor(null)} /> : null}
    {composer ? <SocialComposer initialMode={composer} onClose={() => setComposer(null)} onDone={created} /> : null}
    {storyViewer ? <StoryViewer groups={storyViewer.groups} start={storyViewer.start} me={me} paused={reporting !== null} onDelete={onDelete} onReport={onReport} onBlock={onBlock} onClose={() => setStoryViewer(null)} onSeen={markStorySeen} onReply={async (story, body) => { await send(`/api/social/stories/${story.id}/reply`, { body }); }} /> : null}
    {reporting ? <ReportDialog what={postMedia(reporting).format === 'story' ? 'story' : 'post'} send={reason => send(`/api/records/${reporting.id}/report`, { reason })} onClose={() => setReporting(null)} /> : null}
  </div>;
}

function MoreSentinel({ onVisible }: { onVisible: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const visible = useRef(onVisible);
  visible.current = onVisible;
  useEffect(() => {
    if (!ref.current) return;
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) visible.current(); }, { rootMargin: '600px' });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return <div ref={ref} className={css.sentinel} role="status">Loading more…</div>;
}
