'use client';

import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { SirIcon, type SirIconName } from '../_sir/icons';
import { canAdmin, useSirSession } from '../_sir/session';
import { SiteFooter, SiteHeader } from '../_sir/SiteShell';
import styles from './SocialWorkspace.module.css';
import feedStyles from './Feed.module.css';
import { ComposerBar, FeedRail, PostCard, PostLightbox, PostSkeleton, ProfileGrid, ProfileHeader, StoriesTray, StoryViewer, groupStories, mediaUrl, postHref, profileHref, type FeedItem, type ProfileDraft, type ProfileHighlight, type ProfileTab, type StoryGroup } from './FeedParts';

type User = { id: number; handle: string; name: string; avatar_url?: string; private?: boolean };
type Person = { id: number; handle: string; name: string; avatar?: string; following?: boolean; private?: boolean; follow_request_pending?: boolean; bio?: string; followers?: number; is_me?: boolean };
type SocialItem = { id: number; owner: number; owner_name?: string; owner_handle?: string; owner_avatar?: string; viewed?: boolean; title?: string; body?: string; extra?: Record<string, unknown>; social?: { format?: string; media?: string; media_ids?: string[]; options?: string[]; votes?: number[]; my_vote?: number | null }; likes?: number; comments?: number; reposts?: number; liked?: boolean; saved?: boolean; reposted?: boolean; my_actions?: string[]; created?: number; updated?: number };
type Notice = { id: number; kind: string; object_id: number; created: number; read: boolean; actor: Person };
type Conversation = { person: Person; last?: { body: string; created: number }; unread: number };
type Message = { id: number; sender: number; recipient: number; body: string; created: number; read_at?: number | null; kind?: string; media?: string; shared_record_id?: number | null };
type LoadFailure = { status: number; message: string; endpoint: string };

class SocialRequestError extends Error {
  status: number;
  endpoint: string;
  constructor(message: string, status: number, endpoint: string) {
    super(message);
    this.name = 'SocialRequestError';
    this.status = status;
    this.endpoint = endpoint;
  }
}

const tabs = [
  ['feed', 'Feed'], ['stories', 'Stories'], ['reels', 'Reels'], ['people', 'People'], ['messages', 'Messages'],
  ['activity', 'Activity'], ['circles', 'Circles'], ['highlights', 'Highlights'], ['polls', 'Polls'], ['drafts', 'Drafts'],
  ['scheduling', 'Scheduling']
] as const;

// The original V7 social rail (desktop) / tab bar (mobile), pointed at the current real routes.
const railItems: Array<{ href: string; view?: string; label: string; icon: SirIconName; desktopOnly?: boolean }> = [
  { href: '/social?view=feed', view: 'feed', label: 'Feed', icon: 'home' },
  { href: '/social?view=reels', view: 'reels', label: 'Reels', icon: 'video' },
  { href: '/social?view=stories', view: 'stories', label: 'Stories', icon: 'stories', desktopOnly: true },
  { href: '/social?view=messages', view: 'messages', label: 'Messages', icon: 'social' },
  { href: '/social?view=activity', view: 'activity', label: 'Activity', icon: 'activity', desktopOnly: true },
  { href: '/social?view=people', view: 'people', label: 'People', icon: 'search' },
  { href: '/social/profile', view: 'profile', label: 'Profile', icon: 'you' },
  { href: '/social?view=circles', view: 'circles', label: 'Circles', icon: 'circles', desktopOnly: true },
  { href: '/live', label: 'Live', icon: 'live' },
  { href: '/', label: 'Network', icon: 'discover', desktopOnly: true }
];

async function api<T = any>(url: string, init: RequestInit = {}) {
  let response: Response;
  try {
    response = await fetch(url, { credentials: 'include', ...init, headers: { ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...(init.headers || {}) } });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'Network request failed.';
    console.error(`[social] network failure: ${url}`, cause);
    throw new SocialRequestError(`Network error: ${message}`, 0, url);
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = String(payload.error || payload.detail || `Request failed (${response.status}).`);
    console.error(`[social] HTTP ${response.status}: ${url}`, { status: response.status, message });
    throw new SocialRequestError(message, response.status, url);
  }
  return payload as T;
}

function jsonBody(value: unknown) { return JSON.stringify(value); }
function avatarLabel(person: { name?: string; handle?: string }) { return (person.name || person.handle || '?').slice(0, 1).toUpperCase(); }
function dateLabel(seconds?: number) { return seconds ? new Date(seconds * 1000).toLocaleString() : ''; }
function LoadErrorBanner({ failure, onRetry }: { failure: LoadFailure; onRetry: () => void }) {
  const prefix = failure.status ? `Request failed (${failure.status})` : 'Network request failed';
  return <div className={styles.error} role="alert">
    <div>{prefix}: {failure.message}</div>
    <button type="button" className={`${styles.button} ${styles.buttonSmall} ${styles.buttonGhost}`} onClick={onRetry}>Try again</button>
  </div>;
}

type Account = Person & { website?: string; posts?: number; following_count?: number };

export default function SocialWorkspace({ profileHandle, postId }: { profileHandle?: string; postId?: number } = {}) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const requestedView = searchParams.get('view') || 'feed';
  const requested = requestedView === 'schedule' ? 'scheduling' : requestedView;
  const view: string = profileHandle ? 'profile' : postId ? 'post' : tabs.some(([key]) => key === requested) ? requested : 'feed';
  const here = profileHandle ? profileHref(profileHandle) : postId ? postHref(postId) : `/social?view=${view}`;
  const session = useSirSession();
  const me: User | null = session.user;
  const [feed, setFeed] = useState<SocialItem[]>([]);
  const [stories, setStories] = useState<SocialItem[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [thread, setThread] = useState<Message[]>([]);
  const [peer, setPeer] = useState<Person | null>(null);
  const [circles, setCircles] = useState<any[]>([]);
  const [drafts, setDrafts] = useState<SocialItem[]>([]);
  const [schedule, setSchedule] = useState<any[]>([]);
  const [messageMode, setMessageMode] = useState('off');
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [loadFailure, setLoadFailure] = useState<LoadFailure | null>(null);
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);
  const [compose, setCompose] = useState({ title: '', body: '', format: 'text', visibility: 'public', options: '', due: '' });
  const [uploads, setUploads] = useState<File[]>([]);
  const [messageBody, setMessageBody] = useState('');
  const [circleForm, setCircleForm] = useState({ name: '', description: '', visibility: 'public' });
  const [highlightTitle, setHighlightTitle] = useState('');
  const [selectedStories, setSelectedStories] = useState<number[]>([]);
  const [storyViewer, setStoryViewer] = useState<{ groups: StoryGroup[]; start: number; opener: HTMLElement | null } | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [feedReady, setFeedReady] = useState(false);
  const [storiesReady, setStoriesReady] = useState(false);
  const [suggestedIds, setSuggestedIds] = useState<number[]>([]);
  const composerRef = useRef<HTMLFormElement>(null);
  const composeRequested = searchParams.get('compose') === '1';
  const signInHref = `/account?mode=login&returnTo=${encodeURIComponent(here)}`;
  const requestedRecipient = (searchParams.get('to') || '').trim();
  const requestedShare = Number(searchParams.get('share') || 0);
  const shareFromUrl = Number.isSafeInteger(requestedShare) && requestedShare > 0 ? requestedShare : null;
  const [shareItem, setShareItem] = useState<number | null>(shareFromUrl);
  const [profile, setProfile] = useState<Person | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [account, setAccount] = useState<Account | null>(null);
  const [accountPosts, setAccountPosts] = useState<SocialItem[]>([]);
  const [profileHighlights, setProfileHighlights] = useState<ProfileHighlight[]>([]);
  const [profileStories, setProfileStories] = useState<SocialItem[]>([]);
  const [post, setPost] = useState<SocialItem | null>(null);
  const [pageReady, setPageReady] = useState(false);
  const [profileTab, setProfileTab] = useState<ProfileTab>('posts');
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [profileEditing, setProfileEditing] = useState(false);
  const [profileDraft, setProfileDraft] = useState<ProfileDraft>({ name: '', bio: '', website: '', private: false });

  useEffect(() => {
    setProfileTab('posts');
    setLightboxIndex(null);
    setProfileEditing(false);
  }, [profileHandle]);

  const refreshFeed = async (feedView = 'all') => {
    const payload = await api<{ items: SocialItem[] }>(`/api/social/feed?view=${encodeURIComponent(feedView)}`);
    setFeed(payload.items || []);
  };

  const load = async () => {
    setError('');
    setLoadFailure(null);
    try {
      if (view === 'profile' && profileHandle) {
        setPageReady(false);
        const handle = encodeURIComponent(profileHandle);
        const card = await api<Account>(`/api/social/accounts/${handle}`);
        const activeProfileTab: ProfileTab = profileTab === 'saved' && !card.is_me ? 'posts' : profileTab;
        if (activeProfileTab !== profileTab) setProfileTab(activeProfileTab);
        const postsUrl = activeProfileTab === 'reels'
          ? `/api/social/accounts/${handle}/posts?format=reel`
          : activeProfileTab === 'saved'
            ? '/api/social/feed?view=saved'
            : `/api/social/accounts/${handle}/posts`;
        const [posts, storyResult, highlightResult] = await Promise.all([
          api<{ items: SocialItem[] }>(postsUrl),
          api<{ items: SocialItem[] }>('/api/social/stories'),
          api<{ items: { id: number; title: string }[] }>(`/api/social/highlights?owner=${card.id}`)
        ]);
        const highlightDetails = await Promise.all((highlightResult.items || []).map(highlight => api<{ id: number; title: string; items: SocialItem[] }>(`/api/social/highlights/${highlight.id}`).catch(() => null)));
        setAccount(card);
        setAccountPosts(posts.items || []);
        setProfileStories((storyResult.items || []).filter(item => Number(item.owner) === Number(card.id)));
        setProfileHighlights(highlightDetails.filter((highlight): highlight is { id: number; title: string; items: SocialItem[] } => Boolean(highlight)).map(highlight => ({ id: highlight.id, title: highlight.title, items: highlight.items || [] })));
      }
      if (view === 'post' && postId) setPost(await api<SocialItem>(`/api/social/posts/${postId}`));
      if (view === 'feed') { const [, result] = await Promise.all([refreshFeed('all'), api<{ items: SocialItem[] }>('/api/social/stories')]); setStories(result.items || []); }
      if (view === 'people') { const result = await api<{ items: Person[] }>(`/api/social/accounts?q=${encodeURIComponent(search)}`); setPeople(result.items || []); }
      if (view === 'activity') { const result = await api<{ items: Notice[] }>('/api/social/notices'); setNotices(result.items || []); }
      if (view === 'messages') {
        const [result, pref] = await Promise.all([
          api<{ items: Conversation[] }>('/api/social/messages'),
          api<{ mode: string }>('/api/social/messages/preferences')
        ]);
        setConversations(result.items || []);
        setMessageMode(pref.mode);
        if (requestedRecipient) {
          const target = await api<Person>(`/api/social/accounts/${encodeURIComponent(requestedRecipient)}`);
          setPeer(target);
          const threadResult = await api<{ items: Message[] }>(`/api/social/messages/${target.id}`);
          setThread(threadResult.items || []);
        } else {
          setPeer(null);
          setThread([]);
        }
      }
      if (view === 'stories') { const result = await api<{ items: SocialItem[] }>('/api/social/stories'); setStories(result.items || []); }
      if (view === 'highlights') { await api('/api/social/highlights'); const result = await api<{ items: SocialItem[] }>('/api/social/stories'); setStories(result.items || []); }
      if (view === 'reels') { const result = await api<{ items: SocialItem[] }>('/api/social/reels'); setFeed(result.items || []); }
      if (view === 'circles') { const result = await api<{ items: any[] }>('/api/social/circles'); setCircles(result.items || []); }
      if (view === 'drafts') { const result = await api<{ items: SocialItem[] }>('/api/social/drafts'); setDrafts(result.items || []); }
      if (view === 'scheduling') { const result = await api<{ items: any[] }>('/api/social/schedule'); setSchedule(result.items || []); }
      if (view === 'polls') { const result = await api<{ items: SocialItem[] }>('/api/social/feed?view=all'); setFeed((result.items || []).filter(item => item.social?.format === 'poll')); }
    } catch (cause) {
      const failure = cause instanceof SocialRequestError
        ? { status: cause.status, message: cause.message, endpoint: cause.endpoint }
        : { status: 0, message: cause instanceof Error ? cause.message : 'Social request failed.', endpoint: 'social workspace' };
      console.error(`[social] load failed: ${failure.endpoint}`, cause);
      if (view === 'profile' && failure.status === 404) {
        setAccount(null);
      } else if (view === 'profile' || view === 'feed') {
        setLoadFailure(failure);
      } else {
        setError(failure.message);
      }
    }
    if (view === 'feed' || view === 'stories') { setFeedReady(true); setStoriesReady(true); }
    if (view === 'profile' || view === 'post') setPageReady(true);
  };

  useEffect(() => { void load(); }, [view, requestedRecipient, profileTab]); // eslint-disable-line react-hooks/exhaustive-deps

  const retryLoad = () => {
    setError('');
    setLoadFailure(null);
    if (view === 'profile' || view === 'post') setPageReady(false);
    if (view === 'feed' || view === 'stories') { setFeedReady(false); setStoriesReady(false); }
    void load();
  };

  // "Suggested for you": accounts the signed-in member does not follow yet, picked once per visit so a Follow tap
  // flips the button instead of removing the row.
  useEffect(() => {
    if (view !== 'feed' || !me) return;
    let live = true;
    api<{ items: Person[] }>('/api/social/accounts?q=').then(result => {
      if (!live) return;
      const items = result.items || [];
      setPeople(items);
      setSuggestedIds(items.filter(person => !person.is_me && person.id !== me.id && !person.following && !person.follow_request_pending).slice(0, 5).map(person => person.id));
    }).catch(() => undefined);
    return () => { live = false; };
  }, [view, me?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Links that ask for the composer (?compose=1, such as Discover's Create sign): open it, then drop the flag from the URL.
  useEffect(() => {
    if (!composeRequested || view !== 'feed') return;
    openComposer();
    router.replace('/social?view=feed', { scroll: false });
  }, [composeRequested]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (view === 'messages') setShareItem(shareFromUrl);
  }, [view, shareFromUrl]);

  useEffect(() => {
    if (!account) return;
    setProfileDraft({ name: account.name || '', bio: account.bio || '', website: account.website || '', private: Boolean(account.private) });
  }, [account?.id]);

  const run = async (work: () => Promise<void>, success?: string) => {
    setBusy(true); setError('');
    try { await work(); if (success) setToast(success); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Action failed.'); } finally { setBusy(false); }
  };

  const submitComposer = async (event: FormEvent) => {
    event.preventDefault();
    const format = compose.format;
    await run(async () => {
      const media: string[] = [];
      for (const file of uploads) { const form = new FormData(); form.set('file', file); const uploaded = await api<{ id: string }>('/api/social/media', { method: 'POST', body: form }); media.push(uploaded.id); }
      const payload = { title: compose.title, body: compose.body, format: compose.format, visibility: compose.visibility, options: compose.options.split('\n').map(item => item.trim()).filter(Boolean), media };
      if (compose.due) await api('/api/social/schedule', { method: 'POST', body: jsonBody({ ...payload, due: Math.floor(new Date(compose.due).getTime() / 1000) }) });
      else if (compose.format === 'story') await api('/api/social/stories', { method: 'POST', body: jsonBody(payload) });
      else {
        const published = await api<{ item?: SocialItem }>('/api/social/posts', { method: 'POST', body: jsonBody(payload) });
        if (published.item) {
          const item = published.item;
          setFeed(items => [item, ...items.filter(current => current.id !== item.id)]);
          setAccountPosts(items => account?.id === item.owner && (profileTab === 'posts' || (profileTab === 'reels' && item.social?.format === 'reel')) ? [item, ...items.filter(current => current.id !== item.id)] : items);
          setAccount(current => current && current.id === item.owner ? { ...current, posts: Number(current.posts || 0) + 1 } : current);
        } else {
          await refreshFeed('all');
        }
      }
      setCompose({ title: '', body: '', format: 'text', visibility: 'public', options: '', due: '' }); setUploads([]);
      if (format === 'story') { const result = await api<{ items: SocialItem[] }>('/api/social/stories'); setStories(result.items || []); }
      setComposerOpen(false);
    }, compose.due ? 'Scheduled.' : 'Published.');
  };

  const saveDraft = async () => {
    await run(async () => {
      const media: string[] = [];
      for (const file of uploads) { const form = new FormData(); form.set('file', file); const uploaded = await api<{ id: string }>('/api/social/media', { method: 'POST', body: form }); media.push(uploaded.id); }
      await api('/api/social/drafts', { method: 'POST', body: jsonBody({ ...compose, options: compose.options.split('\n').filter(Boolean), media }) });
      setCompose({ title: '', body: '', format: 'text', visibility: 'public', options: '', due: '' });
      setUploads([]);
      if (view === 'drafts') await load();
    }, 'Draft saved.');
  };

  // Likes, saves and reposts update the card in place (optimistically) instead of reloading the whole feed, which
  // also replaced the Reels list with the main feed and never refreshed liked state in Stories.
  const patchItem = (id: number, patch: (item: SocialItem) => SocialItem) => {
    setFeed(items => items.map(item => item.id === id ? patch(item) : item));
    setStories(items => items.map(item => item.id === id ? patch(item) : item));
    setAccountPosts(items => items.map(item => item.id === id ? patch(item) : item));
    setPost(current => current && current.id === id ? patch(current) : current);
  };
  const action = async (item: SocialItem, kind: 'like' | 'save' | 'repost', desired?: boolean) => {
    if (!me) { setError('Sign in to like, save or repost.'); return; }
    const flag = kind === 'like' ? 'liked' : kind === 'save' ? 'saved' : 'reposted';
    const count = kind === 'like' ? 'likes' : kind === 'repost' ? 'reposts' : null;
    const next = desired ?? !item[flag];
    const apply = (value: boolean) => patchItem(item.id, current => Boolean(current[flag]) === value ? current : { ...current, [flag]: value, ...(count ? { [count]: Math.max(0, Number(current[count] || 0) + (value ? 1 : -1)) } : {}) });
    apply(next);
    try { await api(`/api/records/${item.id}/action`, { method: 'POST', body: jsonBody({ kind, active: next }) }); }
    catch (cause) { apply(!next); setError(cause instanceof Error ? cause.message : 'Action failed.'); }
  };

  const vote = async (item: SocialItem, choice: number) => {
    await run(async () => {
      const result = await api(`/api/social/polls/${item.id}/vote`, { method: 'POST', body: jsonBody({ choice }) });
      const apply = (current: SocialItem) => current.id === item.id ? { ...current, social: { ...current.social, options: result.options, votes: result.votes, my_vote: result.my_vote } } : current;
      setFeed(items => items.map(apply));
      // The post page (/social/post/<id>) shows `post`, not the feed list.
      setPost(current => current ? apply(current) : current);
    }, 'Vote recorded.');
  };

  const searchPeople = async (event: FormEvent) => { event.preventDefault(); await run(async () => { const result = await api<{ items: Person[] }>(`/api/social/accounts?q=${encodeURIComponent(search)}`); setPeople(result.items || []); }); };
  const follow = async (person: Person) => { await run(async () => { const result = await api<{ following: boolean; requested: boolean }>(`/api/social/accounts/${person.id}/follow`, { method: 'POST', body: jsonBody({ active: !person.following && !person.follow_request_pending }) }); setPeople(items => items.map(item => item.id === person.id ? { ...item, following: result.following, follow_request_pending: result.requested } : item)); setAccount(current => current?.id === person.id ? { ...current, following: result.following, follow_request_pending: result.requested } : current); }, 'Follow state saved.'); };
  const markNotices = async () => { await run(async () => { await api('/api/social/notices/read', { method: 'POST', body: jsonBody({}) }); setNotices(items => items.map(item => ({ ...item, read: true }))); }, 'Activity marked read.'); };
  const openConversation = async (conversation: Conversation) => { setPeer(conversation.person); await run(async () => { const result = await api<{ items: Message[] }>(`/api/social/messages/${conversation.person.id}`); setThread(result.items || []); await api(`/api/social/messages/${conversation.person.id}/read`, { method: 'POST', body: jsonBody({}) }); }); };
  const startMessage = (person: Person) => { if (!me) { window.location.href = signInHref; return; } setPeer(person); setThread([]); const params = new URLSearchParams({ view: 'messages', to: person.handle }); router.push(`/social?${params.toString()}`); };
  const send = async (event: FormEvent) => { event.preventDefault(); if (!peer || (!messageBody.trim() && !shareItem)) return; await run(async () => { await api(`/api/social/messages/${peer.id}`, { method: 'POST', body: jsonBody({ body: messageBody, kind: shareItem ? 'share' : 'text', shared_record_id: shareItem }) }); setMessageBody(''); setShareItem(null); const result = await api<{ items: Message[] }>(`/api/social/messages/${peer.id}`); setThread(result.items || []); const params = new URLSearchParams({ view: 'messages', to: peer.handle }); router.replace(`/social?${params.toString()}`, { scroll: false }); }, 'Message sent.'); };
  const blockPeer = async () => { if (!peer) return; await run(async () => { const result = await api<{ blocked: boolean }>(`/api/social/accounts/${peer.id}/block`, { method: 'POST', body: jsonBody({ active: !blocked }) }); setBlocked(result.blocked); if (result.blocked) setPeer(null); }, blocked ? 'Account unblocked.' : 'Account blocked.'); };
  const openProfile = async (person: Person) => { await run(async () => { const result = await api<Person>(`/api/social/accounts/${person.handle}`); setProfile(result); }); };
  const markStorySeen = (story: FeedItem) => {
    setStories(items => items.map(item => item.id === story.id && !item.viewed ? { ...item, viewed: true } : item));
    if (me) void api(`/api/social/stories/${story.id}/view`, { method: 'POST', body: jsonBody({}) }).catch(() => undefined);
  };
  const replyToStory = async (story: FeedItem, body: string) => { await api(`/api/social/stories/${story.id}/reply`, { method: 'POST', body: jsonBody({ body }) }); };
  const storyGroups = useMemo(() => groupStories(stories as FeedItem[]), [stories]);
  const profileStoryGroups = useMemo(() => groupStories(profileStories as FeedItem[]), [profileStories]);
  const myStories = storyGroups.find(group => group.owner === me?.id) || null;
  const otherStories = storyGroups.filter(group => group.owner !== me?.id);
  // The viewer keeps the order it opened with, so marking Stories seen does not reshuffle accounts mid-swipe.
  const openStories = (group: StoryGroup, opener: HTMLElement | null = null) => {
    const groups = myStories ? [myStories, ...otherStories] : otherStories;
    setStoryViewer({ groups, start: Math.max(0, groups.findIndex(item => item.owner === group.owner)), opener });
  };
  const openProfileStory = () => {
    if (!profileStoryGroups.length) return;
    setStoryViewer({ groups: profileStoryGroups, start: 0, opener: null });
  };
  const openHighlight = (highlight: ProfileHighlight) => {
    if (!account || !highlight.items.length) return;
    const items = highlight.items.map(item => ({ ...item, owner: account.id, owner_handle: account.handle, owner_name: account.name, owner_avatar: account.avatar }));
    setStoryViewer({ groups: groupStories(items as FeedItem[]), start: 0, opener: null });
  };
  const openComposer = (format?: string) => {
    if (format) setCompose(current => ({ ...current, format }));
    setComposerOpen(true);
    window.requestAnimationFrame(() => {
      composerRef.current?.scrollIntoView({ block: 'nearest' });
      composerRef.current?.querySelector<HTMLElement>('input, textarea, select')?.focus({ preventScroll: true });
    });
  };
  const sharePost = (item: FeedItem) => { if (!me) { window.location.href = signInHref; return; } setShareItem(item.id); const params = new URLSearchParams({ view: 'messages', share: String(item.id) }); router.push(`/social?${params.toString()}`); };
  const saveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await run(async () => {
      // Always send the current website value, including when the user only edits name or bio.
      await api('/api/social/profile', { method: 'PUT', body: jsonBody({ name: profileDraft.name, bio: profileDraft.bio, website: profileDraft.website, private: profileDraft.private }) });
      const refreshed = await api<Account>('/api/social/profile');
      setAccount(current => current ? { ...current, name: refreshed.name, bio: refreshed.bio, website: refreshed.website, private: refreshed.private, posts: refreshed.posts, followers: refreshed.followers, following_count: refreshed.following_count } : current);
      setProfileEditing(false);
    }, 'Profile saved.');
  };
  const followSuggested = async (person: Person) => {
    const active = !person.following && !person.follow_request_pending;
    const set = (following?: boolean, requested?: boolean) => setPeople(items => items.map(item => item.id === person.id ? { ...item, following, follow_request_pending: requested } : item));
    set(active && !person.private, active && Boolean(person.private));
    try { const result = await api<{ following: boolean; requested: boolean }>(`/api/social/accounts/${person.id}/follow`, { method: 'POST', body: jsonBody({ active }) }); set(result.following, result.requested); }
    catch (cause) { set(person.following, person.follow_request_pending); setError(cause instanceof Error ? cause.message : 'Follow failed.'); }
  };
  const suggestions = suggestedIds.map(id => people.find(person => person.id === id)).filter((person): person is Person => Boolean(person));
  const setMessaging = async (mode: string) => { setMessageMode(mode); await run(async () => { await api('/api/social/messages/preferences', { method: 'PUT', body: jsonBody({ mode }) }); }, 'Message permissions saved.'); };
  const createCircleAction = async (event: FormEvent) => { event.preventDefault(); await run(async () => { await api('/api/social/circles', { method: 'POST', body: jsonBody(circleForm) }); setCircleForm({ name: '', description: '', visibility: 'public' }); await load(); }, 'Circle created.'); };
  const createHighlightAction = async (event: FormEvent) => { event.preventDefault(); await run(async () => { await api('/api/social/highlights', { method: 'POST', body: jsonBody({ title: highlightTitle, story_ids: selectedStories }) }); setHighlightTitle(''); setSelectedStories([]); }, 'Highlight saved.'); };

  const composerFields = <>
    <label className={styles.field}>Title<input value={compose.title} onChange={event => setCompose({ ...compose, title: event.target.value })} maxLength={160} /></label>
    <label className={styles.field}>Message<textarea value={compose.body} onChange={event => setCompose({ ...compose, body: event.target.value })} maxLength={20000} /></label>
    <div className={styles.row}><label className={styles.field}>Format<select value={compose.format} onChange={event => setCompose({ ...compose, format: event.target.value })}><option value="text">Post</option><option value="photo">Photo</option><option value="video">Video</option><option value="reel">Reel</option><option value="poll">Poll</option><option value="story">Story</option></select></label><label className={styles.field}>Visibility<select value={compose.visibility} onChange={event => setCompose({ ...compose, visibility: event.target.value })}><option value="public">Public</option><option value="members">Members</option></select></label></div>
    {compose.format === 'poll' && <label className={styles.field}>Poll options (one per line)<textarea value={compose.options} onChange={event => setCompose({ ...compose, options: event.target.value })} /></label>}
    {['photo', 'video', 'reel', 'audio', 'story'].includes(compose.format) && <label className={styles.field}>Upload media<input type="file" multiple accept="image/*,video/*,audio/*" onChange={event => setUploads(Array.from(event.target.files || []))} />{uploads.length > 0 && <small className={styles.muted}>{uploads.length} file{uploads.length === 1 ? '' : 's'} ready for server upload.</small>}</label>}
    <label className={styles.field}>Schedule (optional)<input type="datetime-local" value={compose.due} onChange={event => setCompose({ ...compose, due: event.target.value })} /></label>
    <div className={styles.row}><button className={`${styles.button} ${styles.buttonLime}`} disabled={busy || !me}>{compose.due ? 'Schedule' : 'Publish'}</button><button type="button" className={`${styles.button} ${styles.buttonGhost}`} disabled={busy || !me} onClick={saveDraft}>Save draft</button>{!me && <span className={styles.muted}>Sign in to publish.</span>}</div>
  </>;
  const composer = <form ref={composerRef} className={`${styles.panel} ${styles.compose} ${styles.form}`} onSubmit={submitComposer}>
    <div><div className={styles.eyebrow}>THE SOCIAL STRIP / CREATE</div><h2>Publish into the conversation<span className="sir-dot">.</span></h2><p className={styles.muted}>Post, upload, ask with a poll, share a Story or Reel, save a draft, or schedule it for later.</p></div>
    {composerFields}
  </form>;
  // The Feed's compact "Start a post…" bar opens the same fields inline, in the dark card style.
  const inlineComposer = <form id="feed-composer" ref={composerRef} className={`${styles.panel} ${styles.form} ${feedStyles.composer}`} onSubmit={submitComposer} aria-label="Create a post">
    <div className={feedStyles.composerHead}><h2>Create a post</h2><button type="button" className={`${styles.button} ${styles.buttonSmall} ${styles.buttonGhost}`} onClick={() => setComposerOpen(false)}>Close</button></div>
    {composerFields}
  </form>;

  const renderPost = (item: SocialItem) => <PostCard key={item.id} item={item as FeedItem} me={me} signInHref={signInHref} onAction={(post, kind, desired) => void action(post as SocialItem, kind, desired)} onVote={(post, choice) => vote(post as SocialItem, choice)} onShare={sharePost} />;

  const content = (() => {
    if (view === 'profile') return <div className={feedStyles.profileShell}><div className={feedStyles.profileContainer}>
      {loadFailure ? <LoadErrorBanner failure={loadFailure} onRetry={retryLoad} /> : !pageReady ? <PostSkeleton /> : !account ? <div className={styles.empty}>This profile isn't available.</div> : <>
        <ProfileHeader
          account={account}
          own={Boolean(account.is_me || account.id === me?.id)}
          editing={profileEditing}
          draft={profileDraft}
          tab={profileTab}
          busy={busy}
          highlights={profileHighlights}
          hasStory={profileStoryGroups.length > 0}
          onStory={openProfileStory}
          onEdit={() => setProfileEditing(value => !value)}
          onSettings={() => setProfileEditing(value => !value)}
          onSave={saveProfile}
          onCancel={() => { setProfileEditing(false); setProfileDraft({ name: account.name || '', bio: account.bio || '', website: account.website || '', private: Boolean(account.private) }); }}
          onNewPost={() => router.push('/social?view=feed&compose=1')}
          onFollow={() => void follow(account)}
          onMessage={() => startMessage(account)}
          onTabChange={next => { setProfileTab(next); setPageReady(false); setLightboxIndex(null); }}
          onHighlightOpen={openHighlight}
          onFieldChange={(field, value) => setProfileDraft(current => ({ ...current, [field]: value }))}
        />
        {accountPosts.length ? <ProfileGrid items={accountPosts as FeedItem[]} reels={profileTab === 'reels'} onOpen={setLightboxIndex} /> : <div className={styles.empty}>{profileTab === 'saved' ? 'No saved posts yet.' : account.is_me ? 'No posts yet. Share your first post from the Feed.' : `@${account.handle} hasn't posted yet.`}</div>}
      </>}
    </div></div>;
    if (view === 'post') return <div className={feedStyles.shell}><div className={feedStyles.grid}><div className={feedStyles.column}>
      <h1 className={feedStyles.srOnly}>Post</h1>
      {!pageReady ? <PostSkeleton /> : post ? <PostCard key={post.id} item={post as FeedItem} me={me} signInHref={signInHref} detail onAction={(item, kind, desired) => void action(item as SocialItem, kind, desired)} onVote={(item, choice) => vote(item as SocialItem, choice)} onShare={sharePost} /> : <div className={styles.empty}>This post isn't available. It may have been removed, or only some members can see it.</div>}
    </div></div></div>;
    if (view === 'feed') return <div className={feedStyles.shell}><div className={feedStyles.grid}>
      <div className={feedStyles.column}>
        <h1 className={feedStyles.srOnly}>Feed</h1>
        {loadFailure ? <LoadErrorBanner failure={loadFailure} onRetry={retryLoad} /> : <>
          <StoriesTray me={me} mine={myStories} groups={otherStories} ready={storiesReady} onOpen={openStories} onAdd={() => openComposer('story')} />
          <ComposerBar me={me} open={composerOpen} signInHref={signInHref} onOpen={openComposer} />
          {composerOpen && inlineComposer}
          {!feedReady ? <><PostSkeleton /><PostSkeleton /></> : feed.length ? feed.map(renderPost) : <div className={styles.empty}>Your feed is empty. Start a post above.</div>}
        </>}
      </div>
      <FeedRail me={me} suggestions={suggestions} onFollow={person => void followSuggested(person as Person)} signInHref={signInHref} />
    </div></div>;
    if (view === 'people') return <div className={styles.layout}><main className={styles.main}><section className={styles.panel}><div className={styles.eyebrow}>PEOPLE / ACCOUNT DISCOVERY</div><h2>Find the voices.</h2><form className={styles.search} onSubmit={searchPeople}><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search names and handles" /><button className={`${styles.button} ${styles.buttonLime}`}>Search</button></form><div className={styles.personList}>{people.length ? people.map(person => <div className={styles.person} key={person.id}><div className={styles.avatar}>{avatarLabel(person)}</div><button className={styles.personName} onClick={() => void openProfile(person)}><strong>{person.name}</strong><small>@{person.handle}{person.private ? ' · private' : ''}</small></button>{person.id !== me?.id && <><button className={`${styles.button} ${styles.buttonSmall} ${person.following || person.follow_request_pending ? styles.buttonGhost : styles.buttonLime}`} onClick={() => follow(person)}>{person.following ? 'Following' : person.follow_request_pending ? 'Requested' : person.private ? 'Request' : 'Follow'}</button><button className={`${styles.button} ${styles.buttonSmall} ${styles.buttonGhost}`} onClick={() => startMessage(person)}>Message</button></>}</div>) : <div className={styles.empty}>No accounts match this search.</div>}</div></section>{profile && <section className={styles.panel}><div className={styles.split}><div><div className={styles.eyebrow}>PROFILE</div><h3>{profile.name}</h3><p className={styles.muted}>@{profile.handle} · {profile.private ? 'Private account' : 'Public account'}</p></div><button className={`${styles.button} ${styles.buttonSmall} ${styles.buttonGhost}`} onClick={() => setProfile(null)}>Close</button></div><p>{profile.bio || 'No bio yet.'}</p><div className={styles.row}>{profile.id !== me?.id && <><button className={`${styles.button} ${styles.buttonLime}`} onClick={() => follow(profile)}>{profile.following ? 'Following' : profile.follow_request_pending ? 'Requested' : profile.private ? 'Request to follow' : 'Follow'}</button><button className={`${styles.button} ${styles.buttonGhost}`} onClick={() => startMessage(profile)}>Message</button></>}</div></section>}</main><aside className={styles.side}>{composer}</aside></div>;
    if (view === 'activity') return <section className={styles.panel}><div className={styles.split}><div><div className={styles.eyebrow}>ACTIVITY / NOTIFICATIONS</div><h2>What moved.</h2></div><button className={`${styles.button} ${styles.buttonLime}`} onClick={markNotices}>Mark read</button></div><div className={styles.noticeList}>{notices.length ? notices.map(notice => <div className={`${styles.notice} ${notice.read ? '' : styles.unread}`} key={notice.id}>{notice.actor.name} (@{notice.actor.handle}) {notice.kind.replace('_', ' ')} · {notice.object_id}<small>{dateLabel(notice.created)}</small></div>) : <div className={styles.empty}>No activity yet. Likes, comments, follows, mentions, and messages will appear here.</div>}</div></section>;
    if (view === 'messages') return <div className={styles.layout}><main className={styles.main}><section className={styles.panel}><div className={styles.split}><div><div className={styles.eyebrow}>MESSAGES / MODERATION</div><h2>Private conversations.</h2></div><label className={styles.field}>Accept messages<select value={messageMode} onChange={event => void setMessaging(event.target.value)}><option value="off">Nobody</option><option value="following">People I follow</option><option value="all">Everyone</option></select></label></div><div className={styles.conversationList}>{conversations.length ? conversations.map(conversation => <button className={styles.conversation} key={conversation.person.id} onClick={() => void openConversation(conversation)}><div className={styles.avatar}>{avatarLabel(conversation.person)}</div><div><strong>{conversation.person.name}</strong><small>{conversation.last?.body || 'Start a conversation'}</small></div>{conversation.unread > 0 && <b>{conversation.unread}</b>}</button>) : <div className={styles.empty}>No conversations yet. Set message access above, then start from People.</div>}</div></section></main><aside className={styles.side}>{peer ? <section className={styles.panel}><div className={styles.split}><h3>{peer.name}</h3><div className={styles.row}><button className={`${styles.button} ${styles.buttonSmall} ${styles.buttonGhost}`} onClick={() => void blockPeer()}>{blocked ? 'Unblock' : 'Block'}</button><button className={`${styles.button} ${styles.buttonSmall} ${styles.buttonGhost}`} onClick={() => setPeer(null)}>Close</button></div></div>{shareItem && <div className={styles.notice}>A post is attached. Send it with your message or leave the note empty.</div>}<div className={styles.thread}>{thread.map(message => <div key={message.id} className={`${styles.bubble} ${message.sender === me?.id ? styles.bubbleMine : ''}`}>{message.kind === 'share' && <small>Shared post #{message.shared_record_id}</small>}{message.body}<small>{dateLabel(message.created)}</small></div>)}</div><form className={styles.form} onSubmit={send}><textarea value={messageBody} onChange={event => setMessageBody(event.target.value)} placeholder="Write a message" /><button className={`${styles.button} ${styles.buttonLime}`}>Send</button></form></section> : <div className={styles.empty}>Choose a conversation.</div>}</aside></div>;
    if (view === 'stories') return <div className={styles.layout}><main className={styles.main}><section className={styles.panel}><div className={styles.eyebrow}>STORIES / 24-HOUR MEDIA</div><h2>Right now.</h2>{stories.length || me ? <StoriesTray me={me} mine={myStories} groups={otherStories} ready={storiesReady} onOpen={openStories} onAdd={() => openComposer('story')} /> : <div className={styles.empty}>No active Stories. Share one from the composer.</div>}</section>{stories.map(renderPost)}</main><aside className={styles.side}>{composer}</aside></div>;
    if (view === 'reels') return <section className={styles.panel}><div className={styles.eyebrow}>REELS / VIDEO</div><h2>Short-form, in motion.</h2>{feed.length ? <div className={styles.shorts}>{feed.map(item => <div className={styles.short} key={item.id}>{item.social?.media && <video src={mediaUrl(item.social.media)} controls playsInline preload="metadata" />}{item.body && <p>{item.body}</p>}<div className={styles.postActions}><button onClick={() => action(item, 'like')}>Like {Number(item.likes || 0)}</button><button onClick={() => action(item, 'repost')}>Repost</button></div></div>)}</div> : <div className={styles.empty}>No Reels have been published.</div>}</section>;
    if (view === 'circles') return <div className={styles.layout}><main className={styles.main}><section className={styles.panel}><div className={styles.eyebrow}>CIRCLES / CONTROLLED AUDIENCES</div><h2>Smaller rooms.</h2><div className={styles.circleList}>{circles.length ? circles.map(circle => <div className={styles.circle} key={circle.id}><div className={styles.split}><h3>{circle.name}</h3>{!circle.joined ? <button className={`${styles.button} ${styles.buttonSmall} ${styles.buttonLime}`} onClick={() => run(async () => { await api(`/api/social/circles/${circle.id}/join`, { method: 'POST', body: jsonBody({}) }); await load(); }, 'Joined circle.')}>Join</button> : circle.owner !== me?.id && <button className={`${styles.button} ${styles.buttonSmall} ${styles.buttonGhost}`} onClick={() => run(async () => { await api(`/api/social/circles/${circle.id}/leave`, { method: 'POST', body: jsonBody({}) }); await load(); }, 'Left circle.')}>Leave</button>}</div><p>{circle.description || 'No description.'}</p><small>{circle.members} members · {circle.visibility}</small></div>) : <div className={styles.empty}>No circles are available yet.</div>}</div></section></main><aside className={styles.side}><form className={`${styles.panel} ${styles.form}`} onSubmit={createCircleAction}><div className={styles.eyebrow}>CREATE A CIRCLE</div><label className={styles.field}>Name<input value={circleForm.name} onChange={event => setCircleForm({ ...circleForm, name: event.target.value })} /></label><label className={styles.field}>Description<textarea value={circleForm.description} onChange={event => setCircleForm({ ...circleForm, description: event.target.value })} /></label><label className={styles.field}>Visibility<select value={circleForm.visibility} onChange={event => setCircleForm({ ...circleForm, visibility: event.target.value })}><option value="public">Public</option><option value="private">Private</option></select></label><button className={`${styles.button} ${styles.buttonLime}`}>Create circle</button></form></aside></div>;
    if (view === 'drafts') return <section className={styles.panel}><div className={styles.eyebrow}>DRAFTS / UNPUBLISHED</div><h2>Unpublished work.</h2>{drafts.length ? <div className={styles.draftList}>{drafts.map(draft => <div className={styles.circle} key={draft.id}><div className={styles.split}><h3>{draft.title || 'Untitled draft'}</h3><span className={styles.eyebrow}>{String(draft.extra?.format || 'text')}</span></div><p>{draft.body || 'Empty draft.'}</p><small>Saved {dateLabel(draft.updated || draft.created)}</small></div>)}</div> : <div className={styles.empty}>No drafts yet. Save a draft from the composer to finish it later.</div>}</section>;
    if (view === 'scheduling') return <section className={styles.panel}><div className={styles.eyebrow}>SCHEDULING / NEXT UP</div><h2>Next up.</h2>{schedule.length ? <div className={styles.scheduleList}>{schedule.map(item => <div className={styles.circle} key={item.id}><div className={styles.split}><h3>{item.title || 'Untitled'}</h3><span>{item.status}</span></div><p>{item.body || 'No body.'}</p><small>{new Date(item.due * 1000).toLocaleString()}</small></div>)}</div> : <div className={styles.empty}>No scheduled posts. Add a future server time in the composer.</div>}</section>;
    if (view === 'polls') return <section className={styles.main}>{composer}{feed.length ? feed.map(renderPost) : <div className={styles.empty}>No polls yet. Ask the network from the composer.</div>}</section>;
    if (view === 'highlights') return <div className={styles.layout}><main className={styles.main}><section className={styles.panel}><div className={styles.eyebrow}>HIGHLIGHTS / CURATED STORIES</div><h2>Keep the moments.</h2><div className={styles.circleList}><HighlightList /></div></section></main><aside className={styles.side}><form className={`${styles.panel} ${styles.form}`} onSubmit={createHighlightAction}><label className={styles.field}>Highlight title<input value={highlightTitle} onChange={event => setHighlightTitle(event.target.value)} /></label><p className={styles.muted}>Choose published Stories to keep in this highlight.</p><div className={styles.personList}>{stories.map(story => <label className={styles.row} key={story.id}><input type="checkbox" checked={selectedStories.includes(story.id)} onChange={event => setSelectedStories(event.target.checked ? [...selectedStories, story.id] : selectedStories.filter(id => id !== story.id))} />{story.title || story.body?.slice(0, 40) || `Story ${story.id}`}</label>)}</div><button className={`${styles.button} ${styles.buttonLime}`}>Create highlight</button></form></aside></div>;
    return null;
  })();

  return <div className={styles.app}>
    <SiteHeader
      session={session}
      returnTo={here}
      flush
      menuLabel="Social modules"
      menuItems={tabs.map(([key, label]) => ({ href: `/social?view=${key}`, label, active: view === key }))}
    />
    <nav className={styles.rail} aria-label="Primary navigation">
      <Link className={styles.railBrand} href="/">SIR<span className="sir-dot">.</span> NETWORK</Link>
      {railItems.map(item => <Link key={item.href} className={item.desktopOnly ? styles.desktopOnly : ''} href={item.href} title={item.label} aria-current={item.view === view ? 'page' : undefined}><SirIcon name={item.icon} /><span className={styles.railLabel}>{item.label}</span></Link>)}
      {canAdmin(session.user) ? <Link href="/admin" title="Admin"><SirIcon name="studio" /><span className={styles.railLabel}>Admin</span></Link> : null}
    </nav>
    <main className={styles.page} id="main" tabIndex={-1}>
      {!['feed', 'profile', 'post'].includes(view) && <div className={styles.heading}><div><div className={styles.eyebrow}>SIR. NETWORK / THE SOCIAL STRIP</div><h1>{tabs.find(([key]) => key === view)?.[1]}<span className="sir-dot">.</span></h1></div><p>Black church news, gospel conversation, culture, commentary, gossip, and the secular stories shaping the moment.</p></div>}
      {error && <div className={styles.error} role="alert">{error}</div>}{toast && <div className={styles.notice} role="status" onClick={() => setToast('')}>{toast}</div>}{content}
      <SiteFooter />
    </main>
    {view === 'profile' && lightboxIndex !== null ? <PostLightbox
      items={accountPosts as FeedItem[]}
      index={lightboxIndex}
      me={me}
      signInHref={signInHref}
      onClose={() => setLightboxIndex(null)}
      onPrevious={() => setLightboxIndex(index => Math.max(0, (index ?? 0) - 1))}
      onNext={() => setLightboxIndex(index => Math.min(accountPosts.length - 1, (index ?? 0) + 1))}
      onFollow={account && !account.is_me ? () => void follow(account) : undefined}
      followLabel={account?.following ? 'Following' : account?.follow_request_pending ? 'Requested' : 'Follow'}
      onAction={(item, kind, desired) => void action(item as SocialItem, kind, desired)}
      onVote={(item, choice) => vote(item as SocialItem, choice)}
      onShare={sharePost}
    /> : null}
    {storyViewer && <StoryViewer groups={storyViewer.groups} start={storyViewer.start} opener={storyViewer.opener} me={me} onClose={() => setStoryViewer(null)} onSeen={markStorySeen} onReply={replyToStory} />}
  </div>;
}

function HighlightList() { const [items, setItems] = useState<any[]>([]); useEffect(() => { api<{ items: any[] }>('/api/social/highlights').then(result => setItems(result.items || [])).catch(() => setItems([])); }, []); return items.length ? <>{items.map(item => <div className={styles.circle} key={item.id}><h3>{item.title}</h3><small>{item.items} Stories · {dateLabel(item.created)}</small></div>)}</> : <div className={styles.empty}>No highlights yet. Create one from published Stories.</div>; }
