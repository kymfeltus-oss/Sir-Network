'use client';

import { type ReactNode, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { watchHref, type Replay } from '../DiscoverReplays';
import CinematicHeader, { ProfileTools, VisitorActions, cinematicFonts } from './CinematicHeader';
import { SocialIcon } from './SocialIcons';
import { SafeImage, postMedia, useDialog, type FeedItem, type FeedProfile, type ProfileTab } from './SocialShared';
import { api, post as send } from './socialApi';
import header from './CinematicHeader.module.css';
import css from './ExecutiveProfile.module.css';

/* The executive layer over the cinematic header. Everything here comes from GET /api/social/accounts/<handle>/executive,
   which answers only for an account the server has verified; nothing in the browser decides who is an executive. */

type Identity = { slug: string; designation: string; displayName: string | null; emblem: string; verification: string; collection: string; replayCategory: string | null };
export type ExecutiveData = {
  header: { handle: string; name: string; bio: string; portrait: string | null; metrics: { followers: number; following: number; likes: number }; viewer: { can_message: boolean } };
  executive: { identity: Identity; headline: string; signature: string | null; banner: string | null; greeting: { url: string; title: string; duration: number; peaks: number[] } | null; collection: { title: string; items: FeedItem[] } };
};

/** The executive profile behind a handle, or null for a standard one. A failed read also means the standard profile. */
export async function loadExecutive(accountPath: string): Promise<ExecutiveData | null> {
  const data = await api<ExecutiveData | { executive: null }>(`${accountPath}/executive`).catch(() => null);
  return data?.executive ? data as ExecutiveData : null;
}

export function Crown() {
  return <svg className={css.crown} viewBox="0 0 52 36" aria-hidden="true" focusable="false">
    <defs><linearGradient id="exec-gold" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#ffe9a6" /><stop offset=".45" stopColor="#e5ab35" /><stop offset="1" stopColor="#b77a17" /></linearGradient></defs>
    <g fill="url(#exec-gold)"><path d="M6 12.500 15.500 20 26 6.500 36.500 20 46 12.500 42 29H10z" /><rect x="10" y="31" width="32" height="4" rx="1.500" /><circle cx="26" cy="3.800" r="3.300" /><circle cx="4.200" cy="10.500" r="3" /><circle cx="47.800" cy="10.500" r="3" /></g>
  </svg>;
}

/** The engineer's emblem, with the fine circuit lines that run behind the name. */
function CodeEmblem() {
  return <>
    <svg className={css.crown} viewBox="0 0 52 36" aria-hidden="true" focusable="false">
      <defs><linearGradient id="exec-platinum" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#ffffff" /><stop offset=".5" stopColor="#b9bbc1" /><stop offset="1" stopColor="#f1f2f4" /></linearGradient></defs>
      <path d="M14.500 7 3 18l11.500 11M37.500 7 49 18 37.500 29M30.500 3.500l-9 29" fill="none" stroke="url(#exec-platinum)" strokeWidth="4.400" strokeLinejoin="miter" />
    </svg>
    <svg className={css.circuit} viewBox="0 0 420 300" aria-hidden="true" focusable="false">
      <path d="M110 85h165M126 108h152l29 29M304 99l34 32M222 245h82l34-33h44M346 231h34M253 276h57" />
      <g><circle cx="278" cy="86" r="3" /><circle cx="309" cy="139" r="3" /><circle cx="340" cy="133" r="3" /><circle cx="343" cy="231" r="3" /><circle cx="313" cy="276" r="3" /></g>
    </svg>
  </>;
}

export function Verified({ label, platinum }: { label: string; platinum: boolean }) {
  // A twelve-pointed seal.
  const seal = Array.from({ length: 24 }, (_, index) => { const angle = index * Math.PI / 12; const radius = index % 2 ? 10.100 : 11.700; return `${(12 + radius * Math.sin(angle)).toFixed(2)},${(12 - radius * Math.cos(angle)).toFixed(2)}`; }).join(' ');
  return <svg className={css.verified} viewBox="0 0 24 24" role="img" aria-label={label}>{platinum ? <defs><linearGradient id="exec-seal" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#f4f5f7" /><stop offset=".5" stopColor="#b4b6bc" /><stop offset="1" stopColor="#dfe0e4" /></linearGradient></defs> : null}<polygon points={seal} fill={platinum ? 'url(#exec-seal)' : '#eeb03c'} stroke={platinum ? 'url(#exec-seal)' : '#eeb03c'} strokeWidth="1.200" strokeLinejoin="round" /><path d="m7.800 12.300 2.900 2.900 5.600-6" fill="none" stroke="#150f02" strokeWidth="2.200" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

function Greeting({ greeting }: { greeting: NonNullable<ExecutiveData['executive']['greeting']> }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [failed, setFailed] = useState(false);
  const { duration, peaks } = greeting;
  const seek = (seconds: number) => { const next = Math.min(duration, Math.max(0, seconds)); if (audio.current) audio.current.currentTime = next; setAt(next); };
  const toggle = () => { const player = audio.current; if (!player) return; if (playing) { player.pause(); return; } setFailed(false); player.play().catch(cause => { if (cause?.name !== 'AbortError') setFailed(true); }); };
  const bars = peaks.length ? peaks : Array.from({ length: 48 }, () => 12);
  return <section className={css.greeting} aria-label={greeting.title}>
    <audio ref={audio} src={greeting.url} preload="none" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => { setPlaying(false); setAt(0); }} onTimeUpdate={event => setAt(event.currentTarget.currentTime)} onError={() => { setPlaying(false); setFailed(true); }} />
    <button type="button" className={css.play} onClick={toggle} aria-label={playing ? 'Pause' : `Play: ${greeting.title}`}><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">{playing ? <path d="M7 5h3.500v14H7zM13.500 5H17v14h-3.500z" /> : <path d="M8 5v14l11-7z" />}</svg></button>
    <strong>{failed ? 'This greeting can’t play right now.' : greeting.title}</strong>
    <div className={css.wave} role="slider" tabIndex={0} aria-label="Position in the greeting" aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.round(at)} aria-valuetext={`${clock(at)} of ${clock(duration)}`}
      onPointerDown={event => { const box = event.currentTarget.getBoundingClientRect(); seek((event.clientX - box.left) / box.width * duration); }}
      onKeyDown={event => { const step = event.key === 'ArrowRight' ? 2 : event.key === 'ArrowLeft' ? -2 : 0; if (step) { event.preventDefault(); seek(at + step); } }}>
      {bars.map((peak, index) => <i key={index} className={at > 0 && index / bars.length <= at / duration ? css.heard : undefined} style={{ height: `${Math.max(8, peak)}%` }} />)}
    </div>
    <time>{clock(playing || at ? duration - at : duration)}</time>
  </section>;
}

const PlayDot = () => <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#fff" /><path d="M9.500 7v10l8-5z" fill="#0b0b0d" /></svg>;

type Spotlight = { mode?: string; title?: string; locked?: boolean };
type Countdown = { now: number; isLive: boolean; show: { title: string; startsAt: string } | null };

const newest = (left: Replay, right: Replay) => (right.publishedAt || 0) - (left.publishedAt || 0) || right.id - left.id;
async function loadReplays(category: string) {
  const { items } = await api<{ items: Replay[] }>('/api/live/catalog');
  return (items || []).filter(replay => String(replay.category || '').trim().toLowerCase() === category.toLowerCase()).sort(newest);
}

function startsIn(milliseconds: number) {
  const minutes = Math.max(1, Math.ceil(milliseconds / 60000));
  if (minutes < 60) return `Starts in ${minutes} min`;
  if (minutes < 1440) return `Starts in ${Math.floor(minutes / 60)} hr ${minutes % 60} min`;
  const days = Math.floor(minutes / 1440);
  return `Starts in ${days} ${days === 1 ? 'day' : 'days'}`;
}

/** The show: on air now, next up, or its newest replay. "Live" appears only while the live room says so. */
function ShowBanner({ show, art, replays }: { show: string; art: string | null; replays: Replay[] | null }) {
  const [spotlight, setSpotlight] = useState<Spotlight | null>(null);
  const [next, setNext] = useState<{ title: string; startsIn: number } | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      if (document.hidden) return;
      void api<Spotlight>('/api/live/spotlight').then(body => { if (!cancelled) setSpotlight(body); }).catch(() => { if (!cancelled) setSpotlight(current => current || {}); });
      void api<Countdown>('/api/live/countdown').then(body => { if (!cancelled) { const wait = body.show ? Date.parse(body.show.startsAt) - body.now : 0; setNext(body.show && wait > 0 ? { title: body.show.title, startsIn: wait } : null); } }).catch(() => undefined);
    };
    load();
    const timer = window.setInterval(load, 30000);
    document.addEventListener('visibilitychange', load);
    return () => { cancelled = true; window.clearInterval(timer); document.removeEventListener('visibilitychange', load); };
  }, []);
  const live = spotlight?.mode === 'live';
  const replay = replays?.[0];
  const state = live && spotlight?.locked ? { badge: 'SOCIETY LIVE', title: spotlight.title || show, line: 'Members only', href: '/society', tone: css.badgeGold }
    : live ? { badge: 'LIVE', title: spotlight?.title || show, line: 'Watch live', href: '/live', tone: '' }
    // Nothing is claimed until the live room has answered.
    : !spotlight ? { badge: '', title: show, line: 'Visit the live room', href: '/live', tone: '' }
    : next ? { badge: 'UP NEXT', title: next.title || show, line: startsIn(next.startsIn), href: '/live', tone: css.badgeGold }
    : replay ? { badge: 'REPLAY', title: show, line: 'Watch the latest replay', href: watchHref(replay), tone: css.badgeGold }
    : { badge: '', title: show, line: 'Visit the live room', href: '/live', tone: '' };
  return <Link className={css.banner} href={state.href}>
    {art ? <img src={art} alt="" /> : null}
    {state.badge ? <span className={`${css.badge} ${state.tone}`}>{state.badge}</span> : null}
    <strong>{state.title}</strong>
    <span className={css.bannerLine}><PlayDot />{state.line}</span>
  </Link>;
}

/** Opens the collection. There is no banner while the collection is empty. */
function CollectionBanner({ collection, art, onOpen }: { collection: ExecutiveData['executive']['collection']; art: string | null; onOpen: () => void }) {
  const watch = collection.items.some(item => ['video', 'reel'].includes(postMedia(item).format));
  return <button type="button" className={`${css.banner} ${css.bannerLab}`} onClick={onOpen}>
    {art ? <img src={art} alt="" /> : null}
    <span className={`${css.badge} ${css.badgeLime}`}>FEATURED</span>
    <strong>Inside {collection.title}</strong>
    <span className={css.bannerLine}><PlayDot />{watch ? 'Watch now' : 'Take a look'}</span>
  </button>;
}

function Replays({ replays, category }: { replays: Replay[] | null; category: string }) {
  if (!replays) return <p className={css.empty} role="status">Loading…</p>;
  if (!replays.length) return <p className={css.empty}>{category ? `No ${category} replays yet.` : 'No replays yet.'}</p>;
  return <div className={css.replays}>{replays.map(replay => <Link key={replay.id} href={watchHref(replay)}><span><SafeImage src={replay.thumbnailUrl || '/assets/sirstudiodesktop.webp'} alt="" loading="lazy" />{replay.durationLabel ? <small>{replay.durationLabel}</small> : null}</span><strong>{replay.title}</strong></Link>)}</div>;
}

/** Live alerts are only ever turned on by the button inside this sheet, after it says what will be sent and where. */
function AlertSheet({ on, onSaved, onClose }: { on: boolean; onSaved: () => void; onClose: () => void }) {
  const dialog = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useDialog(dialog, onClose);
  const accept = () => { setBusy(true); setError(''); send('/api/live/alerts').then(onSaved).catch(cause => { setError(cause instanceof Error ? cause.message : 'Alerts could not be turned on.'); setBusy(false); }); };
  return <div className={css.scrim} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={css.sheet} role="dialog" aria-modal="true" aria-labelledby="alert-title" tabIndex={-1} ref={dialog}>
      <h2 id="alert-title">{on ? 'Live alerts are on' : 'Get live alerts?'}</h2>
      {on ? <p>We’ll tell you when SIR. NETWORK goes live. To stop, use the unsubscribe link in any alert email, or reply STOP to a text.</p>
        : <p>We’ll contact you each time SIR. NETWORK goes live, by email and by text, using the email and mobile number on your account. Message and data rates may apply. You can stop at any time with the unsubscribe link in the email, or by replying STOP to a text.</p>}
      {error ? <p role="alert" className={css.sheetError}>{error}</p> : null}
      <div className={css.sheetActions}>{on ? <button type="button" className={header.button} onClick={onClose}>Close</button> : <><button type="button" className={`${header.button} ${header.primary}`} disabled={busy} onClick={accept}>Turn on alerts</button><button type="button" className={header.button} onClick={onClose}>Not now</button></>}</div>
    </div>
  </div>;
}

export default function ExecutiveProfile({ data, account, own, signedIn, busy, tab, menu, grid, onTab, onBack, onFollow, onMessage, onSignIn, onNotice }: {
  data: ExecutiveData; account: FeedProfile; own: boolean; signedIn: boolean; busy: boolean; tab: ProfileTab;
  /** The links and actions of the "More" menu. */
  menu: ReactNode;
  /** The posts of the open tab. */
  grid: ReactNode;
  onTab: (tab: ProfileTab) => void; onBack: () => void; onFollow: () => void; onMessage: () => void; onSignIn: () => void; onNotice: (text: string) => void;
}) {
  const { identity, headline, signature, banner, greeting, collection } = data.executive;
  const category = identity.replayCategory || '';
  const platinum = identity.verification === 'platinum';
  const name = identity.displayName || data.header.name;
  const tabsRow = useRef<HTMLElement>(null);
  // Without a category of the replay library there is nothing to wait for.
  const [replays, setReplays] = useState<Replay[] | null>(category ? null : []);
  const [alerts, setAlerts] = useState(false);
  const [asking, setAsking] = useState(false);
  const [signed, setSigned] = useState(false);
  useEffect(() => { if (category) loadReplays(category).then(setReplays).catch(() => setReplays([])); }, [category]);
  useEffect(() => { if (signedIn && !own) api<{ subscribed?: boolean }>('/api/live/alerts').then(body => setAlerts(Boolean(body.subscribed))).catch(() => undefined); }, [signedIn, own]);

  const message = () => { if (signedIn && !data.header.viewer.can_message) onNotice(`${data.header.name} isn’t accepting messages from you right now.`); else onMessage(); };
  const tabs: [ProfileTab, string][] = [['posts', 'Posts'], ['reels', 'Clips'], ['replays', 'Replays'], ['picks', collection.title]];

  return <div className={`${css.profile} ${platinum ? css.platinum : ''} ${cinematicFonts}`}>
    <CinematicHeader name={name} handle={data.header.handle} tagline={headline || data.header.bio} portrait={data.header.portrait} metrics={data.header.metrics}
      eyebrow={<span className={css.designation}>{identity.emblem === 'platinum-engineering' ? <CodeEmblem /> : <Crown />}{identity.designation}</span>}
      badge={<Verified platinum={platinum} label={platinum ? 'Verified engineer' : 'Verified network owner'} />}
      signature={signature ? <span className={`${css.signature} ${signed ? css.signed : ''}`}><img src={signature} alt={`${name}’s signature`} onLoad={() => setSigned(true)} ref={image => { if (image?.complete && image.naturalWidth) setSigned(true); }} /></span> : null}
      tools={<ProfileTools name={name} menu={menu} onBack={onBack} onNotice={onNotice} />}
      actions={own ? <Link className={`${header.button} ${header.primary}`} href="/executive-profile">Edit profile</Link>
        : <VisitorActions following={Boolean(account.following)} requested={Boolean(account.follow_request_pending)} isPrivate={Boolean(account.private)} busy={busy} onFollow={onFollow} onMessage={message}
          extra={<button type="button" className={`${header.button} ${header.square} ${alerts ? css.bellOn : ''}`} aria-label={alerts ? 'Live alerts are on' : 'Get live alerts'} aria-haspopup="dialog" onClick={() => { if (signedIn) setAsking(true); else onSignIn(); }}><SocialIcon name="activity" /></button>} />} />
    {greeting ? <Greeting key={greeting.url} greeting={greeting} /> : null}
    {category ? <ShowBanner show={category} art={banner} replays={replays} /> : collection.items.length ? <CollectionBanner collection={collection} art={banner} onOpen={() => { onTab('picks'); tabsRow.current?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }} /> : null}
    <nav className={css.tabs} ref={tabsRow} aria-label="Profile content">{tabs.map(([key, label]) => <button type="button" key={key} aria-pressed={tab === key} onClick={() => onTab(key)}>{label}</button>)}</nav>
    <div className={css.grid}>{tab === 'replays' ? <Replays replays={replays} category={category} /> : grid}</div>
    {asking ? <AlertSheet on={alerts} onClose={() => setAsking(false)} onSaved={() => { setAlerts(true); setAsking(false); onNotice('Live alerts are on.'); }} /> : null}
  </div>;
}
