'use client';

import { FormEvent, type CSSProperties, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { SirIcon, type SirIconName } from '../_sir/icons';
import { canAdmin, useSirSession } from '../_sir/session';
import { SiteFooter, SiteHeader } from '../_sir/SiteShell';
import styles from './SocialWorkspace.module.css';

type User = { id: number; handle: string; name: string; avatar_url?: string; private?: boolean };
type Person = { id: number; handle: string; name: string; avatar?: string; following?: boolean; private?: boolean; follow_request_pending?: boolean; bio?: string; followers?: number };
type SocialItem = { id: number; owner: number; owner_name?: string; owner_handle?: string; title?: string; body?: string; extra?: Record<string, unknown>; social?: { format?: string; media?: string; media_ids?: string[]; options?: string[]; votes?: number[]; my_vote?: number | null }; likes?: number; comments?: number; reposts?: number; liked?: boolean; saved?: boolean; reposted?: boolean; my_actions?: string[]; created?: number; updated?: number };
type Notice = { id: number; kind: string; object_id: number; created: number; read: boolean; actor: Person };
type Conversation = { person: Person; last?: { body: string; created: number }; unread: number };
type Message = { id: number; sender: number; recipient: number; body: string; created: number; read_at?: number | null; kind?: string; media?: string; shared_record_id?: number | null };

const tabs = [
  ['feed', 'Feed'], ['people', 'People'], ['activity', 'Activity'], ['messages', 'Messages'], ['stories', 'Stories'],
  ['highlights', 'Highlights'], ['reels', 'Reels'], ['circles', 'Circles'], ['drafts', 'Drafts'], ['scheduling', 'Scheduling'],
  ['polls', 'Polls'], ['creator', 'Creator']
] as const;

// The original V7 social rail (desktop) / tab bar (mobile), pointed at the current real routes.
const railItems: Array<{ href: string; view?: string; label: string; icon: SirIconName; desktopOnly?: boolean }> = [
  { href: '/social?view=feed', view: 'feed', label: 'Feed', icon: 'home' },
  { href: '/social?view=reels', view: 'reels', label: 'Reels', icon: 'video' },
  { href: '/social?view=stories', view: 'stories', label: 'Stories', icon: 'stories', desktopOnly: true },
  { href: '/social?view=messages', view: 'messages', label: 'Messages', icon: 'social' },
  { href: '/social?view=activity', view: 'activity', label: 'Activity', icon: 'activity', desktopOnly: true },
  { href: '/social?view=people', view: 'people', label: 'People', icon: 'search' },
  { href: '/social?view=circles', view: 'circles', label: 'Circles', icon: 'circles', desktopOnly: true },
  { href: '/social?view=creator', view: 'creator', label: 'Creator tools', icon: 'create', desktopOnly: true },
  { href: '/live', label: 'Live', icon: 'live' },
  { href: '/', label: 'Network', icon: 'discover', desktopOnly: true }
];

async function api<T = any>(url: string, init: RequestInit = {}) {
  const response = await fetch(url, { credentials: 'include', ...init, headers: { ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...(init.headers || {}) } });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(String(payload.error || payload.detail || `Request failed (${response.status}).`));
  return payload as T;
}

function jsonBody(value: unknown) { return JSON.stringify(value); }
function avatarLabel(person: { name?: string; handle?: string }) { return (person.name || person.handle || '?').slice(0, 1).toUpperCase(); }
function dateLabel(seconds?: number) { return seconds ? new Date(seconds * 1000).toLocaleString() : ''; }
function mediaUrl(id: unknown) { const value = String(id || ''); return value.startsWith('http') || value.startsWith('/') ? value : `/api/social/media/${encodeURIComponent(value)}`; }

export default function SocialWorkspace() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const requestedView = searchParams.get('view') || 'feed';
  const requested = requestedView === 'schedule' ? 'scheduling' : requestedView;
  const view = tabs.some(([key]) => key === requested) ? requested : 'feed';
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
  const [metrics, setMetrics] = useState<Record<string, number>>({});
  const [messageMode, setMessageMode] = useState('off');
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);
  const [compose, setCompose] = useState({ title: '', body: '', format: 'text', visibility: 'public', options: '', due: '' });
  const [uploads, setUploads] = useState<File[]>([]);
  const [messageBody, setMessageBody] = useState('');
  const [circleForm, setCircleForm] = useState({ name: '', description: '', visibility: 'public' });
  const [highlightTitle, setHighlightTitle] = useState('');
  const [selectedStories, setSelectedStories] = useState<number[]>([]);
  const [activeStory, setActiveStory] = useState<SocialItem | null>(null);
  const [replyBody, setReplyBody] = useState('');
  const [shareItem, setShareItem] = useState<number | null>(null);
  const [profile, setProfile] = useState<Person | null>(null);
  const [blocked, setBlocked] = useState(false);

  const refreshFeed = async (feedView = 'all') => {
    const payload = await api<{ items: SocialItem[] }>(`/api/social/feed?view=${encodeURIComponent(feedView)}`);
    setFeed(payload.items || []);
  };

  const load = async () => {
    setError('');
    try {
      if (view === 'feed') { await refreshFeed('all'); const result = await api<{ items: SocialItem[] }>('/api/social/stories'); setStories(result.items || []); }
      if (view === 'people') { const result = await api<{ items: Person[] }>(`/api/social/accounts?q=${encodeURIComponent(search)}`); setPeople(result.items || []); }
      if (view === 'activity') { const result = await api<{ items: Notice[] }>('/api/social/notices'); setNotices(result.items || []); }
      if (view === 'messages') { const result = await api<{ items: Conversation[] }>('/api/social/messages'); setConversations(result.items || []); const pref = await api<{ mode: string }>('/api/social/messages/preferences'); setMessageMode(pref.mode); }
      if (view === 'stories') { const result = await api<{ items: SocialItem[] }>('/api/social/stories'); setStories(result.items || []); }
      if (view === 'highlights') { await api('/api/social/highlights'); const result = await api<{ items: SocialItem[] }>('/api/social/stories'); setStories(result.items || []); }
      if (view === 'reels') { const result = await api<{ items: SocialItem[] }>('/api/social/reels'); setFeed(result.items || []); }
      if (view === 'circles') { const result = await api<{ items: any[] }>('/api/social/circles'); setCircles(result.items || []); }
      if (view === 'drafts') { const result = await api<{ items: SocialItem[] }>('/api/social/drafts'); setDrafts(result.items || []); }
      if (view === 'scheduling') { const result = await api<{ items: any[] }>('/api/social/schedule'); setSchedule(result.items || []); }
      if (view === 'polls') { const result = await api<{ items: SocialItem[] }>('/api/social/feed?view=all'); setFeed((result.items || []).filter(item => item.social?.format === 'poll')); }
      if (view === 'creator') setMetrics(await api<Record<string, number>>('/api/social/analytics'));
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Social request failed.'); }
  };

  useEffect(() => { void load(); }, [view]); // eslint-disable-line react-hooks/exhaustive-deps

  const setTab = (next: string) => router.replace(`/social?view=${encodeURIComponent(next)}`);
  const run = async (work: () => Promise<void>, success?: string) => {
    setBusy(true); setError('');
    try { await work(); if (success) setToast(success); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Action failed.'); } finally { setBusy(false); }
  };

  const submitComposer = async (event: FormEvent) => {
    event.preventDefault();
    await run(async () => {
      const media: string[] = [];
      for (const file of uploads) { const form = new FormData(); form.set('file', file); const uploaded = await api<{ id: string }>('/api/social/media', { method: 'POST', body: form }); media.push(uploaded.id); }
      const payload = { title: compose.title, body: compose.body, format: compose.format, visibility: compose.visibility, options: compose.options.split('\n').map(item => item.trim()).filter(Boolean), media };
      if (compose.due) await api('/api/social/schedule', { method: 'POST', body: jsonBody({ ...payload, due: Math.floor(new Date(compose.due).getTime() / 1000) }) });
      else if (compose.format === 'story') await api('/api/social/stories', { method: 'POST', body: jsonBody(payload) });
      else await api('/api/social/posts', { method: 'POST', body: jsonBody(payload) });
      setCompose({ title: '', body: '', format: 'text', visibility: 'public', options: '', due: '' }); setUploads([]); await refreshFeed('all');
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

  const action = async (item: SocialItem, kind: string) => {
    await run(async () => { await api(`/api/records/${item.id}/action`, { method: 'POST', body: jsonBody({ kind, active: !(kind === 'like' ? item.liked : kind === 'save' ? item.saved : item.reposted) }) }); await refreshFeed(view === 'reels' ? 'all' : 'all'); }, 'Saved.');
  };

  const vote = async (item: SocialItem, choice: number) => {
    await run(async () => { const result = await api(`/api/social/polls/${item.id}/vote`, { method: 'POST', body: jsonBody({ choice }) }); setFeed(items => items.map(current => current.id === item.id ? { ...current, social: { ...current.social, options: result.options, votes: result.votes, my_vote: result.my_vote } } : current)); }, 'Vote recorded.');
  };

  const searchPeople = async (event: FormEvent) => { event.preventDefault(); await run(async () => { const result = await api<{ items: Person[] }>(`/api/social/accounts?q=${encodeURIComponent(search)}`); setPeople(result.items || []); }); };
  const follow = async (person: Person) => { await run(async () => { const result = await api(`/api/social/accounts/${person.id}/follow`, { method: 'POST', body: jsonBody({ active: !person.following && !person.follow_request_pending }) }); setPeople(items => items.map(item => item.id === person.id ? { ...item, following: result.following, follow_request_pending: result.requested } : item)); }, 'Follow state saved.'); };
  const markNotices = async () => { await run(async () => { await api('/api/social/notices/read', { method: 'POST', body: jsonBody({}) }); setNotices(items => items.map(item => ({ ...item, read: true }))); }, 'Activity marked read.'); };
  const openConversation = async (conversation: Conversation) => { setPeer(conversation.person); await run(async () => { const result = await api<{ items: Message[] }>(`/api/social/messages/${conversation.person.id}`); setThread(result.items || []); await api(`/api/social/messages/${conversation.person.id}/read`, { method: 'POST', body: jsonBody({}) }); }); };
  const startMessage = (person: Person) => { setPeer(person); setThread([]); setTab('messages'); };
  const send = async (event: FormEvent) => { event.preventDefault(); if (!peer || (!messageBody.trim() && !shareItem)) return; await run(async () => { await api(`/api/social/messages/${peer.id}`, { method: 'POST', body: jsonBody({ body: messageBody, kind: shareItem ? 'share' : 'text', shared_record_id: shareItem }) }); setMessageBody(''); setShareItem(null); const result = await api<{ items: Message[] }>(`/api/social/messages/${peer.id}`); setThread(result.items || []); }, 'Message sent.'); };
  const blockPeer = async () => { if (!peer) return; await run(async () => { const result = await api<{ blocked: boolean }>(`/api/social/accounts/${peer.id}/block`, { method: 'POST', body: jsonBody({ active: !blocked }) }); setBlocked(result.blocked); if (result.blocked) setPeer(null); }, blocked ? 'Account unblocked.' : 'Account blocked.'); };
  const openProfile = async (person: Person) => { await run(async () => { const result = await api<Person>(`/api/social/accounts/${person.handle}`); setProfile(result); }); };
  const openStory = async (story: SocialItem) => { setActiveStory(story); await api(`/api/social/stories/${story.id}/view`, { method: 'POST', body: jsonBody({}) }).catch(() => undefined); };
  const replyToStory = async (event: FormEvent) => { event.preventDefault(); if (!activeStory || !replyBody.trim()) return; await run(async () => { await api(`/api/social/stories/${activeStory.id}/reply`, { method: 'POST', body: jsonBody({ body: replyBody }) }); setReplyBody(''); }, 'Story reply sent.'); };
  const setMessaging = async (mode: string) => { setMessageMode(mode); await run(async () => { await api('/api/social/messages/preferences', { method: 'PUT', body: jsonBody({ mode }) }); }, 'Message permissions saved.'); };
  const createCircleAction = async (event: FormEvent) => { event.preventDefault(); await run(async () => { await api('/api/social/circles', { method: 'POST', body: jsonBody(circleForm) }); setCircleForm({ name: '', description: '', visibility: 'public' }); await load(); }, 'Circle created.'); };
  const createHighlightAction = async (event: FormEvent) => { event.preventDefault(); await run(async () => { await api('/api/social/highlights', { method: 'POST', body: jsonBody({ title: highlightTitle, story_ids: selectedStories }) }); setHighlightTitle(''); setSelectedStories([]); }, 'Highlight saved.'); };

  const composer = <form className={`${styles.panel} ${styles.compose} ${styles.form}`} onSubmit={submitComposer}>
    <div><div className={styles.eyebrow}>THE SOCIAL STRIP / CREATE</div><h2>Publish into the conversation<span className="sir-dot">.</span></h2><p className={styles.muted}>Post, upload, ask with a poll, share a Story or Reel, save a draft, or schedule it for later.</p></div>
    <label className={styles.field}>Title<input value={compose.title} onChange={event => setCompose({ ...compose, title: event.target.value })} maxLength={160} /></label>
    <label className={styles.field}>Message<textarea value={compose.body} onChange={event => setCompose({ ...compose, body: event.target.value })} maxLength={20000} /></label>
    <div className={styles.row}><label className={styles.field}>Format<select value={compose.format} onChange={event => setCompose({ ...compose, format: event.target.value })}><option value="text">Post</option><option value="photo">Photo</option><option value="video">Video</option><option value="reel">Reel</option><option value="poll">Poll</option><option value="story">Story</option></select></label><label className={styles.field}>Visibility<select value={compose.visibility} onChange={event => setCompose({ ...compose, visibility: event.target.value })}><option value="public">Public</option><option value="members">Members</option></select></label></div>
    {compose.format === 'poll' && <label className={styles.field}>Poll options (one per line)<textarea value={compose.options} onChange={event => setCompose({ ...compose, options: event.target.value })} /></label>}
    {['photo', 'video', 'reel', 'audio', 'story'].includes(compose.format) && <label className={styles.field}>Upload media<input type="file" multiple accept="image/*,video/*,audio/*" onChange={event => setUploads(Array.from(event.target.files || []))} />{uploads.length > 0 && <small className={styles.muted}>{uploads.length} file{uploads.length === 1 ? '' : 's'} ready for server upload.</small>}</label>}
    <label className={styles.field}>Schedule (optional)<input type="datetime-local" value={compose.due} onChange={event => setCompose({ ...compose, due: event.target.value })} /></label>
    <div className={styles.row}><button className={`${styles.button} ${styles.buttonLime}`} disabled={busy || !me}>{compose.due ? 'Schedule' : 'Publish'}</button><button type="button" className={`${styles.button} ${styles.buttonGhost}`} disabled={busy || !me} onClick={saveDraft}>Save draft</button>{!me && <span className={styles.muted}>Sign in to publish.</span>}</div>
  </form>;

  const renderPost = (item: SocialItem) => {
    const extra = item.extra || {};
    const format = String(item.social?.format || extra.format || 'text');
    const mediaIds = item.social?.media_ids?.length ? item.social.media_ids : (item.social?.media || extra.media ? [String(item.social?.media || extra.media)] : []);
    const options = item.social?.options || (Array.isArray(extra.options) ? extra.options as string[] : []);
    return <article className={styles.post} key={item.id}><div className={styles.postHeader}><div className={styles.avatar}>{item.owner_name ? item.owner_name.slice(0, 1).toUpperCase() : '?'}</div><div><strong>{item.owner_name || item.owner_handle || 'SIR. NETWORK member'}</strong><small>@{item.owner_handle || 'member'} · {dateLabel(item.created)}</small></div></div>{item.title && <h3 className={styles.postTitle}>{item.title}</h3>}{item.body && <p className={styles.postBody}>{String(item.body)}</p>}{mediaIds.length > 0 && <div className={mediaIds.length > 1 ? styles.mediaGrid : ''}>{mediaIds.map((media, index) => format === 'video' || format === 'reel' ? <video key={media} className={styles.media} src={mediaUrl(media)} controls playsInline preload="metadata" aria-label={`Media ${index + 1}`} /> : format === 'audio' ? <audio key={media} className={styles.media} src={mediaUrl(media)} controls /> : <img key={media} className={styles.media} src={mediaUrl(media)} alt={item.title || `SIR. NETWORK post media ${index + 1}`} />)}</div>}{format === 'poll' && <div className={styles.poll}>{options.map((option, index) => <button key={option} className={styles.pollButton} style={{ '--width': `${Math.min(100, Number(item.social?.votes?.[index] || 0) * 12)}%` } as CSSProperties} onClick={() => vote(item, index)}><span>{option}</span><span>{Number(item.social?.votes?.[index] || 0)}</span></button>)}</div>}<div className={styles.postActions}><button className={item.liked ? styles.active : ''} onClick={() => action(item, 'like')}>Like {Number(item.likes || 0)}</button><button className={item.saved ? styles.active : ''} onClick={() => action(item, 'save')}>Save</button><button className={item.reposted ? styles.active : ''} onClick={() => action(item, 'repost')}>Repost {Number(item.reposts || 0)}</button>{me && <button onClick={() => { setShareItem(item.id); setTab('messages'); }}>Share to DM</button>}<span className={styles.muted}>{Number(item.comments || 0)} comments</span></div></article>;
  };

  const content = (() => {
    if (view === 'feed') return <><div className={styles.layout}><main className={styles.main}><section className={styles.panel}><div className={styles.split}><div><div className={styles.eyebrow}>YOUR FEED</div><h2>Culture in motion.</h2></div><button className={`${styles.button} ${styles.buttonGhost}`} onClick={() => void refreshFeed('all')}>Refresh</button></div>{stories.length > 0 && <div className={styles.storyRail}>{stories.slice(0, 12).map(story => <button className={styles.story} key={story.id} onClick={() => void openStory(story)}><StoryPreview story={story} /><span>{story.owner_name || story.owner_handle}</span></button>)}</div>}</section>{composer}{activeStory && <StoryViewer story={activeStory} replyBody={replyBody} setReplyBody={setReplyBody} onReply={replyToStory} onClose={() => setActiveStory(null)} />}{feed.length ? feed.map(renderPost) : <div className={styles.empty}>Your feed is empty. Publish the first post above.</div>}</main><aside className={styles.side}><SideCard me={me} /><SideLinks setTab={setTab} /></aside></div></>;
    if (view === 'people') return <div className={styles.layout}><main className={styles.main}><section className={styles.panel}><div className={styles.eyebrow}>PEOPLE / ACCOUNT DISCOVERY</div><h2>Find the voices.</h2><form className={styles.search} onSubmit={searchPeople}><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search names and handles" /><button className={`${styles.button} ${styles.buttonLime}`}>Search</button></form><div className={styles.personList}>{people.length ? people.map(person => <div className={styles.person} key={person.id}><div className={styles.avatar}>{avatarLabel(person)}</div><button className={styles.personName} onClick={() => void openProfile(person)}><strong>{person.name}</strong><small>@{person.handle}{person.private ? ' · private' : ''}</small></button>{person.id !== me?.id && <><button className={`${styles.button} ${styles.buttonSmall} ${person.following || person.follow_request_pending ? styles.buttonGhost : styles.buttonLime}`} onClick={() => follow(person)}>{person.following ? 'Following' : person.follow_request_pending ? 'Requested' : person.private ? 'Request' : 'Follow'}</button><button className={`${styles.button} ${styles.buttonSmall} ${styles.buttonGhost}`} onClick={() => startMessage(person)}>Message</button></>}</div>) : <div className={styles.empty}>No accounts match this search.</div>}</div></section>{profile && <section className={styles.panel}><div className={styles.split}><div><div className={styles.eyebrow}>PROFILE</div><h3>{profile.name}</h3><p className={styles.muted}>@{profile.handle} · {profile.private ? 'Private account' : 'Public account'}</p></div><button className={`${styles.button} ${styles.buttonSmall} ${styles.buttonGhost}`} onClick={() => setProfile(null)}>Close</button></div><p>{profile.bio || 'No bio yet.'}</p><div className={styles.row}>{profile.id !== me?.id && <><button className={`${styles.button} ${styles.buttonLime}`} onClick={() => follow(profile)}>{profile.following ? 'Following' : profile.follow_request_pending ? 'Requested' : profile.private ? 'Request to follow' : 'Follow'}</button><button className={`${styles.button} ${styles.buttonGhost}`} onClick={() => startMessage(profile)}>Message</button></>}</div></section>}</main><aside className={styles.side}>{composer}</aside></div>;
    if (view === 'activity') return <section className={styles.panel}><div className={styles.split}><div><div className={styles.eyebrow}>ACTIVITY / NOTIFICATIONS</div><h2>What moved.</h2></div><button className={`${styles.button} ${styles.buttonLime}`} onClick={markNotices}>Mark read</button></div><div className={styles.noticeList}>{notices.length ? notices.map(notice => <div className={`${styles.notice} ${notice.read ? '' : styles.unread}`} key={notice.id}>{notice.actor.name} (@{notice.actor.handle}) {notice.kind.replace('_', ' ')} · {notice.object_id}<small>{dateLabel(notice.created)}</small></div>) : <div className={styles.empty}>No activity yet. Likes, comments, follows, mentions, and messages will appear here.</div>}</div></section>;
    if (view === 'messages') return <div className={styles.layout}><main className={styles.main}><section className={styles.panel}><div className={styles.split}><div><div className={styles.eyebrow}>MESSAGES / MODERATION</div><h2>Private conversations.</h2></div><label className={styles.field}>Accept messages<select value={messageMode} onChange={event => void setMessaging(event.target.value)}><option value="off">Nobody</option><option value="following">People I follow</option><option value="all">Everyone</option></select></label></div><div className={styles.conversationList}>{conversations.length ? conversations.map(conversation => <button className={styles.conversation} key={conversation.person.id} onClick={() => void openConversation(conversation)}><div className={styles.avatar}>{avatarLabel(conversation.person)}</div><div><strong>{conversation.person.name}</strong><small>{conversation.last?.body || 'Start a conversation'}</small></div>{conversation.unread > 0 && <b>{conversation.unread}</b>}</button>) : <div className={styles.empty}>No conversations yet. Set message access above, then start from People.</div>}</div></section></main><aside className={styles.side}>{peer ? <section className={styles.panel}><div className={styles.split}><h3>{peer.name}</h3><div className={styles.row}><button className={`${styles.button} ${styles.buttonSmall} ${styles.buttonGhost}`} onClick={() => void blockPeer()}>{blocked ? 'Unblock' : 'Block'}</button><button className={`${styles.button} ${styles.buttonSmall} ${styles.buttonGhost}`} onClick={() => setPeer(null)}>Close</button></div></div>{shareItem && <div className={styles.notice}>A post is attached. Send it with your message or leave the note empty.</div>}<div className={styles.thread}>{thread.map(message => <div key={message.id} className={`${styles.bubble} ${message.sender === me?.id ? styles.bubbleMine : ''}`}>{message.kind === 'share' && <small>Shared post #{message.shared_record_id}</small>}{message.body}<small>{dateLabel(message.created)}</small></div>)}</div><form className={styles.form} onSubmit={send}><textarea value={messageBody} onChange={event => setMessageBody(event.target.value)} placeholder="Write a message" /><button className={`${styles.button} ${styles.buttonLime}`}>Send</button></form></section> : <div className={styles.empty}>Choose a conversation.</div>}</aside></div>;
    if (view === 'stories') return <div className={styles.layout}><main className={styles.main}><section className={styles.panel}><div className={styles.eyebrow}>STORIES / 24-HOUR MEDIA</div><h2>Right now.</h2><div className={styles.storyRail}>{stories.length ? stories.map(story => <button className={styles.story} key={story.id} onClick={() => void openStory(story)}><StoryPreview story={story} /><span>{story.owner_name || story.owner_handle}</span></button>) : <div className={styles.empty}>No active Stories. Share one from the composer.</div>}</div></section>{activeStory && <StoryViewer story={activeStory} replyBody={replyBody} setReplyBody={setReplyBody} onReply={replyToStory} onClose={() => setActiveStory(null)} />}{stories.map(renderPost)}</main><aside className={styles.side}>{composer}</aside></div>;
    if (view === 'reels') return <section className={styles.panel}><div className={styles.eyebrow}>REELS / VIDEO</div><h2>Short-form, in motion.</h2>{feed.length ? <div className={styles.shorts}>{feed.map(item => <div className={styles.short} key={item.id}>{item.social?.media && <video src={mediaUrl(item.social.media)} controls playsInline preload="metadata" />}{item.body && <p>{item.body}</p>}<div className={styles.postActions}><button onClick={() => action(item, 'like')}>Like {Number(item.likes || 0)}</button><button onClick={() => action(item, 'repost')}>Repost</button></div></div>)}</div> : <div className={styles.empty}>No Reels have been published.</div>}</section>;
    if (view === 'circles') return <div className={styles.layout}><main className={styles.main}><section className={styles.panel}><div className={styles.eyebrow}>CIRCLES / CONTROLLED AUDIENCES</div><h2>Smaller rooms.</h2><div className={styles.circleList}>{circles.length ? circles.map(circle => <div className={styles.circle} key={circle.id}><div className={styles.split}><h3>{circle.name}</h3>{!circle.joined ? <button className={`${styles.button} ${styles.buttonSmall} ${styles.buttonLime}`} onClick={() => run(async () => { await api(`/api/social/circles/${circle.id}/join`, { method: 'POST', body: jsonBody({}) }); await load(); }, 'Joined circle.')}>Join</button> : circle.owner !== me?.id && <button className={`${styles.button} ${styles.buttonSmall} ${styles.buttonGhost}`} onClick={() => run(async () => { await api(`/api/social/circles/${circle.id}/leave`, { method: 'POST', body: jsonBody({}) }); await load(); }, 'Left circle.')}>Leave</button>}</div><p>{circle.description || 'No description.'}</p><small>{circle.members} members · {circle.visibility}</small></div>) : <div className={styles.empty}>No circles are available yet.</div>}</div></section></main><aside className={styles.side}><form className={`${styles.panel} ${styles.form}`} onSubmit={createCircleAction}><div className={styles.eyebrow}>CREATE A CIRCLE</div><label className={styles.field}>Name<input value={circleForm.name} onChange={event => setCircleForm({ ...circleForm, name: event.target.value })} /></label><label className={styles.field}>Description<textarea value={circleForm.description} onChange={event => setCircleForm({ ...circleForm, description: event.target.value })} /></label><label className={styles.field}>Visibility<select value={circleForm.visibility} onChange={event => setCircleForm({ ...circleForm, visibility: event.target.value })}><option value="public">Public</option><option value="private">Private</option></select></label><button className={`${styles.button} ${styles.buttonLime}`}>Create circle</button></form></aside></div>;
    if (view === 'drafts') return <section className={styles.panel}><div className={styles.eyebrow}>DRAFTS / UNPUBLISHED</div><h2>Unpublished work.</h2>{drafts.length ? <div className={styles.draftList}>{drafts.map(draft => <div className={styles.circle} key={draft.id}><div className={styles.split}><h3>{draft.title || 'Untitled draft'}</h3><span className={styles.eyebrow}>{String(draft.extra?.format || 'text')}</span></div><p>{draft.body || 'Empty draft.'}</p><small>Saved {dateLabel(draft.updated || draft.created)}</small></div>)}</div> : <div className={styles.empty}>No drafts yet. Save a draft from the composer to finish it later.</div>}</section>;
    if (view === 'scheduling') return <section className={styles.panel}><div className={styles.eyebrow}>SCHEDULING / NEXT UP</div><h2>Next up.</h2>{schedule.length ? <div className={styles.scheduleList}>{schedule.map(item => <div className={styles.circle} key={item.id}><div className={styles.split}><h3>{item.title || 'Untitled'}</h3><span>{item.status}</span></div><p>{item.body || 'No body.'}</p><small>{new Date(item.due * 1000).toLocaleString()}</small></div>)}</div> : <div className={styles.empty}>No scheduled posts. Add a future server time in the composer.</div>}</section>;
    if (view === 'polls') return <section className={styles.main}>{composer}{feed.length ? feed.map(renderPost) : <div className={styles.empty}>No polls yet. Ask the network from the composer.</div>}</section>;
    if (view === 'highlights') return <div className={styles.layout}><main className={styles.main}><section className={styles.panel}><div className={styles.eyebrow}>HIGHLIGHTS / CURATED STORIES</div><h2>Keep the moments.</h2><div className={styles.circleList}><HighlightList /></div></section></main><aside className={styles.side}><form className={`${styles.panel} ${styles.form}`} onSubmit={createHighlightAction}><label className={styles.field}>Highlight title<input value={highlightTitle} onChange={event => setHighlightTitle(event.target.value)} /></label><p className={styles.muted}>Choose published Stories to keep in this highlight.</p><div className={styles.personList}>{stories.map(story => <label className={styles.row} key={story.id}><input type="checkbox" checked={selectedStories.includes(story.id)} onChange={event => setSelectedStories(event.target.checked ? [...selectedStories, story.id] : selectedStories.filter(id => id !== story.id))} />{story.title || story.body?.slice(0, 40) || `Story ${story.id}`}</label>)}</div><button className={`${styles.button} ${styles.buttonLime}`}>Create highlight</button></form></aside></div>;
    return <section className={styles.panel}><div className={styles.eyebrow}>CREATOR TOOLS / ANALYTICS</div><h2>Know what moved.</h2><div className={styles.metricGrid}>{Object.entries(metrics).map(([key, value]) => <div className={styles.metric} key={key}><strong>{value}</strong><span>{key.replace('_', ' ')}</span></div>)}</div><p className={styles.muted}>Figures are calculated from your published posts, reactions, comments, follows, and Story views. A new account starts at zero.</p></section>;
  })();

  return <div className={styles.app}>
    <SiteHeader session={session} returnTo={`/social?view=${view}`} flush />
    <nav className={styles.rail} aria-label="Primary navigation">
      <Link className={styles.railBrand} href="/">SIR<span className="sir-dot">.</span> NETWORK</Link>
      {railItems.map(item => <Link key={item.href} className={item.desktopOnly ? styles.desktopOnly : ''} href={item.href} title={item.label} aria-current={item.view === view ? 'page' : undefined}><SirIcon name={item.icon} /><span className={styles.railLabel}>{item.label}</span></Link>)}
      {canAdmin(session.user) ? <Link href="/admin" title="Admin"><SirIcon name="studio" /><span className={styles.railLabel}>Admin</span></Link> : null}
    </nav>
    <main className={styles.page} id="main" tabIndex={-1}>
      <div className={styles.heading}><div><div className={styles.eyebrow}>SIR. NETWORK / THE SOCIAL STRIP</div><h1>{tabs.find(([key]) => key === view)?.[1]}<span className="sir-dot">.</span></h1></div><p>Black church news, gospel conversation, culture, commentary, gossip, and the secular stories shaping the moment.</p></div>
      <nav className={styles.tabs} aria-label="Social modules">{tabs.map(([key, label]) => <button key={key} type="button" className={`${styles.tab} ${view === key ? styles.tabActive : ''}`} aria-current={view === key ? 'page' : undefined} onClick={() => setTab(key)}>{label}</button>)}</nav>
      {error && <div className={styles.error} role="alert">{error}</div>}{toast && <div className={styles.notice} role="status" onClick={() => setToast('')}>{toast}</div>}{content}
      <SiteFooter />
    </main>
  </div>;
}

function StoryViewer({ story, replyBody, setReplyBody, onReply, onClose }: { story: SocialItem; replyBody: string; setReplyBody: (value: string) => void; onReply: (event: FormEvent) => void; onClose: () => void }) {
  const media = String(story.social?.media || story.extra?.media || '');
  const format = String(story.social?.format || story.extra?.format || 'story');
  return <section className={styles.panel}><div className={styles.split}><div><div className={styles.eyebrow}>STORY</div><h3>{story.owner_name || story.owner_handle || 'Story'}</h3><small>{dateLabel(story.created)}</small></div><button className={`${styles.button} ${styles.buttonSmall} ${styles.buttonGhost}`} onClick={onClose}>Close</button></div>{media && (format === 'video' ? <video className={styles.media} src={mediaUrl(media)} controls autoPlay playsInline /> : <img className={styles.media} src={mediaUrl(media)} alt={story.title || 'Story media'} />)}{story.body && <p className={styles.postBody}>{String(story.body)}</p>}<form className={styles.form} onSubmit={onReply}><label className={styles.field}>Reply<textarea value={replyBody} onChange={event => setReplyBody(event.target.value)} maxLength={5000} placeholder="Reply to this Story" /></label><button className={`${styles.button} ${styles.buttonLime}`}>Send reply</button></form></section>;
}

function StoryPreview({ story }: { story: SocialItem }) {
  const media = String(story.social?.media || story.extra?.media || '');
  const format = String(story.social?.format || story.extra?.format || 'story');
  if (media && ['video', 'reel'].includes(format)) return <video className={styles.storyMedia} src={mediaUrl(media)} muted playsInline preload="metadata" />;
  if (media) return <img className={styles.storyMedia} src={mediaUrl(media)} alt="" />;
  return <span className={styles.storyPlaceholder} aria-label="Story media unavailable">No media</span>;
}
function SideCard({ me }: { me: User | null }) { return <section className={styles.panel}><div className={styles.eyebrow}>ACCOUNT</div><h3>{me ? `Welcome, ${me.name}.` : 'Sign in to participate.'}</h3><p className={styles.muted}>{me ? `@${me.handle} · welcome to the conversation.` : 'Read the feed freely. Sign in to publish, follow, message, and keep drafts.'}</p>{!me && <a className={`${styles.button} ${styles.buttonLime}`} href="/account?mode=login&returnTo=%2Fsocial">Open account</a>}</section>; }
function SideLinks({ setTab }: { setTab: (view: string) => void }) { return <section className={styles.panel}><div className={styles.eyebrow}>WORKSPACES</div><h3>Make something real.</h3><div className={styles.row}>{['people', 'messages', 'stories', 'reels', 'creator'].map(view => <button className={`${styles.button} ${styles.buttonGhost}`} key={view} type="button" onClick={() => setTab(view)}>{tabs.find(([key]) => key === view)?.[1] || view}</button>)}</div></section>; }
function HighlightList() { const [items, setItems] = useState<any[]>([]); useEffect(() => { api<{ items: any[] }>('/api/social/highlights').then(result => setItems(result.items || [])).catch(() => setItems([])); }, []); return items.length ? <>{items.map(item => <div className={styles.circle} key={item.id}><h3>{item.title}</h3><small>{item.items} Stories · {dateLabel(item.created)}</small></div>)}</> : <div className={styles.empty}>No highlights yet. Create one from published Stories.</div>; }
