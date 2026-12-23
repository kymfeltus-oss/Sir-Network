'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ArrowRight, ChevronRight, Crown, Eye, Play, Radio, Send, UsersRound, Video } from 'lucide-react';
import { SiteFooter, SiteHeader, SiteNav, type SiteBrandLogo, type SiteMenuItem } from './_sir/SiteShell';
import { useSirSession } from './_sir/session';
import CatalogVideoPlayer from './live/CatalogVideoPlayer';
import { impressionRef } from '@/lib/live/track-views';
import DiscoverPollCard, { ProfileByline, type DiscoverPoll, type ProfileSummary } from './DiscoverPollCard';
import DiscoverReplays from './DiscoverReplays';
import styles from './EntryShell.module.css';

type FeedItem = { id: number; owner_name?: string; owner_handle?: string; owner_avatar?: string; title?: string; body?: string; extra?: Record<string, unknown>; social?: { format?: string; media?: string; media_ids?: string[] }; created?: number; likes?: number; comments?: number };
type Channel = { id: number; name: string; handle: string; bio?: string; category?: string; followers?: number };
type Spotlight = { mode?: string; title?: string; owner_name?: string; error?: string; playback_url?: string; poster_url?: string; source_type?: string; locked?: boolean; minTierRank?: number };

function isSpotlight(value: unknown): value is Spotlight {
  if (!value || typeof value !== 'object') return false;
  const mode = (value as Record<string, unknown>).mode;
  return mode === 'live' || mode === 'catalog' || mode === 'offline' || mode === 'unavailable';
}

function societyLiveLabel(rank: number | undefined) {
  if ((rank ?? 2) >= 3) return "SIR Society Live: Founding Socialite Members Only";
  if (rank === 1) return "SIR Society Live: Paid Socialite Members Only";
  return "SIR Society Live: Premier and Founding Members Only";
}

const socialViews = new Set(['feed', 'people', 'activity', 'messages', 'stories', 'highlights', 'reels', 'circles', 'drafts', 'scheduling', 'polls']);
const legacySocialViews: Record<string, string> = {
  all: 'feed', following: 'feed', trending: 'feed', tea: 'feed', saved: 'feed', reposts: 'feed', compose: 'feed', profile: 'feed',
  shorts: 'reels', notices: 'activity', explore: 'people', directory: 'people', command: 'feed', schedule: 'scheduling'
};

/** Old hash links (#live, #social/messages, …) land on the real routes; the home itself is never hash-rendered. */
function legacyRoute(hash: string) {
  const value = hash.replace(/^#/, '').toLowerCase();
  const [route, param = ''] = value.split(/[\/?~]/);
  if (!route || ['discover', 'network', 'main'].includes(route)) return null;
  if (route === 'live') return param === 'join' ? '/live/join' : '/live';
  if (route === 'studio' || value === 'admin/production') return '/owner/cockpit';
  if (route === 'creator') return '/social?view=feed';
  if (['login', 'account', 'you', 'profile'].includes(route)) return '/account?mode=login';
  if (route === 'register') return '/account?mode=register';
  if (route === 'record') return '/social?view=feed';
  if (route === 'social') {
    const view = legacySocialViews[param] || (socialViews.has(param) ? param : 'feed');
    return `/social?view=${encodeURIComponent(view)}`;
  }
  return null;
}

/** Same rules as the Social feed (social/FeedParts mediaUrl): inline data images are used as they are. */
function mediaUrl(id: unknown) { const value = String(id || '').trim(); return value.startsWith('data:image/') || value.startsWith('http') || value.startsWith('/') ? value : `/api/social/media/${encodeURIComponent(value)}`; }
function excerpt(value: unknown, length: number) { const text = String(value || '').trim(); return text.length > length ? `${text.slice(0, length)}…` : text; }
function cleanTitle(value: unknown) { return String(value || '').trim().replace(/[.。]+$/, ''); }
function formatOf(item: FeedItem) { return String(item.social?.format || item.extra?.format || 'post'); }
function formatLabel(item: FeedItem) { const format = formatOf(item); return format === 'text' ? 'post' : format; }
/** A post with a record id opens its detail page; without one it falls back to the Social view for its format. */
function routeFor(item: FeedItem) {
  const id = Number(item.id);
  if (Number.isSafeInteger(id) && id > 0) return `/social/post/${encodeURIComponent(String(id))}`;
  const format = formatOf(item);
  return format === 'poll' ? '/social?view=polls' : ['reel', 'video'].includes(format) ? '/social?view=reels' : '/social?view=feed';
}
function authorOf(item: FeedItem) { return item.owner_name || item.owner_handle || 'SIR. NETWORK'; }
function metaFor(item: FeedItem) { return `${formatLabel(item)} / ${authorOf(item)}`; }
/** "Just now", "12m ago", "4h ago", "3d ago", then a short date. */
function agoOf(seconds: number | undefined) {
  if (!seconds) return '';
  const minutes = Math.floor((Date.now() / 1000 - seconds) / 60);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  if (minutes < 10080) return `${Math.floor(minutes / 1440)}d ago`;
  return new Date(seconds * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
/** What a post with no words is called. */
function untitled(item: FeedItem) { return `New ${formatLabel(item)} from ${authorOf(item)}`; }
function initialsOf(name: string) { return name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase() || 'SN'; }
function imageOf(item: FeedItem) {
  if (formatOf(item) !== 'photo') return '';
  const media = item.social?.media_ids?.[0] || item.social?.media || item.extra?.media;
  return media ? mediaUrl(media) : '';
}

// The Discover shortcuts that used to sit in a pill row under the ticker now live in the header's ☰ menu.
const discoverMenuItems: SiteMenuItem[] = [
  { href: '/', label: 'Discover', active: true },
  { href: '/social?view=feed', label: 'Feed' },
  { href: '/live', label: 'Live' },
  { href: '/society', label: 'Society' },
  { href: '/social?view=reels', label: 'Reels' },
  { href: '/social?view=stories', label: 'Stories' },
  { href: '/social?view=people', label: 'People' },
];
const discoverBrandLogo: SiteBrandLogo = { src: '/assets/sir-network-gold-crown-logo.webp', width: 1536, height: 1024 };

/** The studio set, shown when the live room has no picture of its own to show. */
const STUDIO_POSTER = '/assets/sirstudiodesktop.webp';
const SHOW_TITLE = 'Sunday Night Live';

const fallbackTicker: Array<[string, string]> = [['/live', 'Explore the live room'], ['/social?view=feed', 'Join the conversation'], ['/social?view=people', 'Find your people']];

export default function CityHome() {
  const router = useRouter();
  const session = useSirSession();
  const [latest, setLatest] = useState<FeedItem[] | null>(null);
  const [channels, setChannels] = useState<Channel[] | null>(null);
  // The poll selected for Discover in /admin (GET /api/discovery `poll`): it leads "The latest" and opens its post.
  const [poll, setPoll] = useState<DiscoverPoll | null>(null);
  // The founder's existing profile (GET /api/discovery `founder`), linked from the welcome section.
  const [founder, setFounder] = useState<ProfileSummary | null>(null);
  const [spotlight, setSpotlight] = useState<Spotlight | null>(null);
  const [playing, setPlaying] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const [viewers, setViewers] = useState<number | null>(null);
  const [brokenMedia, setBrokenMedia] = useState<ReadonlySet<number>>(() => new Set());

  useEffect(() => { const target = legacyRoute(window.location.hash); if (target) router.replace(target); }, [router]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/social/feed?view=all', { cache: 'no-store', credentials: 'include' })
      .then(async response => {
        if (!response.ok) throw new Error(`Social feed request failed (${response.status}).`);
        return response.json() as Promise<{ items?: FeedItem[] }>;
      })
      .then(body => {
        if (cancelled || !Array.isArray(body.items)) return;
        const items = body.items;
        setLatest(current => current && current.length > 0 && items.length === 0 ? current : items);
      })
      .catch(() => { /* Keep the server-rendered or last successful feed visible. */ });
    fetch('/api/discovery', { cache: 'no-store', credentials: 'include' })
      .then(async response => {
        if (!response.ok) throw new Error(`Discovery request failed (${response.status}).`);
        return response.json() as Promise<{ channels?: Channel[]; poll?: DiscoverPoll | null; founder?: ProfileSummary | null }>;
      })
      .then(body => {
        if (cancelled) return;
        if (!Array.isArray(body.channels)) return;
        const channels = body.channels;
        if (Object.prototype.hasOwnProperty.call(body, 'poll')) setPoll(body.poll && body.poll.discover && Number(body.poll.id) > 0 ? body.poll : null);
        if (Object.prototype.hasOwnProperty.call(body, 'founder')) setFounder(body.founder && body.founder.handle ? body.founder : null);
        setChannels(current => current && current.length > 0 && channels.length === 0 ? current : channels);
      })
      .catch(() => { /* A transient discovery failure must not erase the rendered page. */ });
    return () => { cancelled = true; };
  }, []);

  // Provider-backed live status: immediate + 30 s, cleared on unmount (the original Discover cadence).
  useEffect(() => {
    let cancelled = false;
    const load = () => fetch('/api/live/spotlight', { cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error(`Live spotlight request failed (${response.status}).`);
        return response.json() as Promise<Spotlight>;
      })
      .then(body => { if (!cancelled && isSpotlight(body)) setSpotlight(body); })
      .catch(() => { /* Keep the last known featured video/live state on a failed refresh. */ });
    void load();
    const id = window.setInterval(() => void load(), 30000);
    return () => { cancelled = true; window.clearInterval(id); };
  }, []);

  const onAir = spotlight?.mode === 'live';
  const liveLocked = Boolean(spotlight?.locked && onAir);
  const watchable = onAir && !liveLocked;
  // The real viewer count, only while a broadcast this visitor can watch is on.
  useEffect(() => {
    if (!watchable) { setViewers(null); return; }
    let cancelled = false;
    const load = () => fetch('/api/live/presence', { cache: 'no-store' })
      .then(async response => response.ok ? response.json() as Promise<{ viewers?: unknown }> : null)
      .then(body => { if (!cancelled && typeof body?.viewers === 'number') setViewers(body.viewers); })
      .catch(() => { /* Keep the last known count. */ });
    void load();
    const id = window.setInterval(() => void load(), 30000);
    return () => { cancelled = true; window.clearInterval(id); };
  }, [watchable]);
  useEffect(() => { setPlaying(false); }, [spotlight?.playback_url]);
  useEffect(() => { setPosterFailed(false); }, [spotlight?.poster_url]);

  const featuredVideo = spotlight?.mode === 'catalog' && Boolean(spotlight.playback_url);
  const liveStatus = !spotlight ? 'Checking live status' : liveLocked ? 'Society live, members only' : onAir ? 'On air' : featuredVideo ? 'Featured video' : spotlight.mode === 'unavailable' ? 'Unavailable' : 'Standing by';
  const liveCopy = !spotlight ? 'Checking the live room…' : liveLocked ? societyLiveLabel(spotlight.minTierRank) : onAir ? 'The live broadcast is on now. Enter the live room to watch.' : featuredVideo ? 'The live room is standing by. Playing a featured video.' : spotlight.mode === 'unavailable' ? 'Live state is unavailable right now.' : 'No active Live Hub video is configured.';
  const tickerItems = latest && latest.length ? latest.slice(0, 8).map(item => [routeFor(item), excerpt(item.title || item.body, 70) || 'New on SIR. NETWORK'] as [string, string]) : fallbackTicker;
  const renderTickerTrack = (hidden = false) => <div className={styles.tickerTrack} aria-hidden={hidden || undefined}>{tickerItems.map(([href, label], index) => <Link key={`${hidden ? 'loop-' : ''}${href}-${index}`} href={href} tabIndex={hidden ? -1 : undefined}>{label}</Link>)}</div>;

  // The latest: one lead post (the newest with a picture that loads, else the newest) and three headlines after it.
  // When a poll is selected for Discover it takes the lead spot and the four newest other posts are the headlines.
  const imageFor = (item: FeedItem) => (brokenMedia.has(item.id) ? '' : imageOf(item));
  const posts = (latest || []).filter(item => item.id !== poll?.id);
  const lead = poll ? undefined : posts.slice(0, 5).find(item => imageFor(item)) || posts[0];
  const leadImage = lead ? imageFor(lead) : '';
  const headlines = poll ? posts.slice(0, 4) : posts.filter(item => item !== lead).slice(0, 3);
  // Trending: the posts already loaded for the ticker, most liked and discussed first. Nothing with no response is "trending".
  const heat = (item: FeedItem) => Number(item.likes || 0) + Number(item.comments || 0);
  const trending = (latest || []).filter(item => heat(item) > 0).sort((left, right) => heat(right) - heat(left)).slice(0, 8);
  const latestLoading = latest === null || channels === null;
  const voices = (channels || []).slice(0, 4);

  const spotlightTitle = spotlight?.title || SHOW_TITLE;
  const poster = <img className={styles.poster} src={!posterFailed && spotlight?.poster_url ? spotlight.poster_url : STUDIO_POSTER} alt="" onError={() => setPosterFailed(true)} />;

  return (
    <div className={styles.page}>
      <SiteHeader session={session} menuItems={discoverMenuItems} brandLogo={discoverBrandLogo} accountInMenu />
      <main className={styles.wrap} id="main" tabIndex={-1}>
        <div className={styles.shell}>
          <div className={styles.ticker}>
            <div className={styles.tickerLabel}>{latest && latest.length ? 'LATEST' : 'EXPLORE'}</div>
            <div className={styles.tickerWindow} tabIndex={0} aria-label={latest && latest.length ? 'Latest published content' : 'Network destinations'}>
              <div className={styles.tickerLoop}>{renderTickerTrack()}{renderTickerTrack(true)}</div>
            </div>
          </div>

          {/* Phones open on the spotlight (this heading and the live card below) instead of the hero banner. */}
          <header className={styles.spotHead}>
            <h1>Culture in Motion</h1>
          </header>

          <section className={styles.stage} aria-label="Founding personality">
            {/* sizes is the width the whole picture is drawn at (see .stageImage). */}
            <img
              className={styles.stageImage}
              src="/assets/city-stage-wide-1449.webp"
              srcSet="/assets/city-stage-wide-725.webp 725w, /assets/city-stage-wide-1087.webp 1087w, /assets/city-stage-wide-1449.webp 1449w"
              sizes="(max-width: 1023px) 100vw, 1449px"
              alt="Sir William G. McCray III, founding personality"
              width={1449}
              height={631}
              fetchPriority="high"
            />
            <div className={styles.stageCopy}>
              <span className={styles.meta}>The SIR Network / Founder</span>
              <h1>Culture.<br /><em>Unfiltered.</em></h1>
              <p>Independent voices. One network. Live, publish, connect, earn.</p>
              <Link className={`sir-pill ${styles.heroJoin}`} href="/live/join"><Radio aria-hidden="true" />JOIN LIVE</Link>
            </div>
          </section>

          <section className={styles.launch} aria-labelledby="live-room-title">
            <div className={styles.launchCopy}>
              <h2 id="live-room-title">Welcome to SIR. NETWORK.</h2>
              <div className={styles.founder}>
                {founder ? <ProfileByline profile={founder} /> : <strong>Sir William G. McCray III</strong>}
                <span className={styles.founderTag}><Crown fill="currentColor" aria-hidden="true" />Founder</span>
              </div>
              <p className={styles.launchLead}>Welcome to the conversation. SIR. NETWORK is a fresh home for Black church news, culture, commentary, and the stories everyone is talking about, with a little secular spice, too. We are bringing the energy, the insight, and the fellowship together in one place.</p>
              <Link className="sir-pill" href="/live"><Video aria-hidden="true" />Enter the live room</Link>
            </div>
            <aside className={styles.liveScreen}>
              <span className={`${styles.meta} ${styles.liveKicker}`} aria-live="polite">{liveStatus}</span>
              {liveLocked ? <Link className={styles.liveFrame} href="/society" aria-label={`${societyLiveLabel(spotlight?.minTierRank)}. Open SIR Society`}>
                {poster}<span className={styles.frameTitle}>{spotlightTitle}</span><span className={`${styles.livePill} ${styles.goldPill}`}>Society live</span>
              </Link> : featuredVideo && playing ? <div className={styles.liveFrame} aria-label={`Featured video: ${spotlightTitle}`}>
                <CatalogVideoPlayer url={spotlight.playback_url!} sourceType={spotlight.source_type} title={spotlightTitle} />
              </div> : featuredVideo ? <button className={styles.liveFrame} type="button" onClick={() => setPlaying(true)} aria-label={`Play the featured video: ${spotlightTitle}`}>
                {poster}<span className={styles.frameTitle}>{spotlightTitle}</span><span className={styles.playButton} aria-hidden="true"><Play fill="currentColor" /></span>
              </button> : <Link className={styles.liveFrame} href="/live" aria-label={onAir ? `Watch live now: ${spotlightTitle}` : 'Open the live room'}>
                {poster}<span className={styles.frameTitle}>{spotlightTitle}</span><span className={styles.playButton} aria-hidden="true"><Play fill="currentColor" /></span>
                {onAir ? <span className={styles.livePill}><Radio aria-hidden="true" />Live now</span> : null}
                {onAir && viewers !== null ? <span className={styles.viewers}><Eye aria-hidden="true" />{viewers.toLocaleString()} watching</span> : null}
              </Link>}
              <div className={styles.liveCopy}>
                <strong className={featuredVideo && playing ? undefined : styles.wideTitle}>{spotlightTitle}</strong>
                {featuredVideo ? null : <p>{liveCopy}</p>}
              </div>
            </aside>
          </section>

          {/* #network is where other pages' "Explore all network pages" lands: the three ways into the network. */}
          <nav className={styles.districts} id="network" aria-label="Ways into the network">
            <Link href="/live"><Radio aria-hidden="true" /><strong>The live room.</strong><ChevronRight aria-hidden="true" /></Link>
            <Link href="/social?view=feed"><UsersRound aria-hidden="true" /><strong>The social strip.</strong><ChevronRight aria-hidden="true" /></Link>
            <Link href="/social?view=feed&compose=1"><Send aria-hidden="true" /><strong>Own your voice.</strong><ChevronRight aria-hidden="true" /></Link>
          </nav>

          {trending.length ? <section className={styles.trending} aria-labelledby="trending-title">
            <h2 id="trending-title"><Link href="/social?view=feed">Trending Now<ChevronRight aria-hidden="true" /></Link></h2>
            <ul>{trending.map(item => {
              const image = imageFor(item);
              return <li key={item.id}><Link href={routeFor(item)}>
                <span className={styles.trendMedia}>{image ? <img src={image} alt="" loading="lazy" onError={() => setBrokenMedia(current => new Set(current).add(item.id))} /> : <span aria-hidden="true">{excerpt(cleanTitle(item.title || item.body), 60) || 'SIR.'}</span>}</span>
                <strong>{excerpt(cleanTitle(item.title || item.body), 60) || untitled(item)}</strong>
                <small>@{item.owner_handle || 'sirnetwork'}</small>
              </Link></li>;
            })}</ul>
          </section> : null}

          <section className={`${styles.discoverSection} ${styles.latestSection}`} aria-labelledby="latest-title">
            <div className={styles.sectionHead}>
              <div><h2 id="latest-title">The latest.</h2><p className={styles.sectionDek}>What the community is posting right now.</p></div>
              <Link href="/social?view=feed">Open the feed<ArrowRight aria-hidden="true" /></Link>
            </div>
            {latestLoading ? <p className="sir-muted" role="status">Loading the latest…</p> : poll || lead ? (
              <div className={styles.latest}>
                {poll ? <DiscoverPollCard poll={poll} /> : lead ? <Link ref={impressionRef(lead.id)} className={styles.lead} href={routeFor(lead)}>
                  {leadImage ? <span className={styles.leadMedia}><img src={leadImage} alt="" loading="lazy" onError={() => setBrokenMedia(current => new Set(current).add(lead.id))} /></span> : null}
                  <span className={styles.leadText}>
                    <span className={styles.meta}>{metaFor(lead)}</span>
                    <strong>{excerpt(cleanTitle(lead.title || lead.body), 110) || untitled(lead)}</strong>
                    {lead.title && lead.body ? <span className={styles.leadDek}>{excerpt(lead.body, 150)}</span> : null}
                  </span>
                </Link> : null}
                {headlines.length ? (
                  <ul className={styles.headlines}>
                    {headlines.map(item => (
                      <li key={item.id} ref={impressionRef(item.id)}><Link href={routeFor(item)}><span className={styles.meta}>{metaFor(item)}</span><strong>{excerpt(cleanTitle(item.title || item.body), 90) || untitled(item)}</strong><span className={styles.author}><i aria-hidden="true">{item.owner_avatar ? <img src={item.owner_avatar} alt="" loading="lazy" /> : initialsOf(authorOf(item)).slice(0, 1)}</i><b>{authorOf(item)}</b>{item.created ? `· ${agoOf(item.created)}` : ''}</span></Link></li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : (
              <p className={styles.empty}>Independent stories and conversations will appear here as members publish.</p>
            )}
          </section>

          <DiscoverReplays className={styles.replays} />

          {/* Shown only when there are creators to point to: "Own your voice" above already invites new ones. */}
          {voices.length ? (
            <section className={styles.discoverSection} aria-labelledby="voices-title">
              <div className={styles.sectionHead}>
                <div><h2 id="voices-title">New voices.</h2><p className={styles.sectionDek}>Creators worth following on SIR. NETWORK.</p></div>
                <Link href="/social?view=people">Find people<ArrowRight aria-hidden="true" /></Link>
              </div>
              <div className={styles.voices}>
                {voices.map(channel => (
                  <Link className={styles.voice} key={channel.id} href="/social?view=people">
                    <span className={styles.voiceMark} aria-hidden="true">{initialsOf(channel.name)}</span>
                    <span className={styles.voiceText}>
                      <strong>{channel.name}</strong>
                      <span className={styles.voiceHandle}>@{channel.handle}{channel.category ? ` · ${channel.category}` : ''}</span>
                      {channel.bio ? <span className={styles.voiceBio}>{channel.bio}</span> : null}
                    </span>
                  </Link>
                ))}
              </div>
            </section>
          ) : null}
        </div>
        <SiteFooter className={styles.footer} />
      </main>
      <SiteNav active="discover" session={session} />
    </div>
  );
}
