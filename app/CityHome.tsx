'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { SiteFooter, SiteHeader, SiteNav } from './_sir/SiteShell';
import { useSirSession } from './_sir/session';
import CatalogVideoPlayer from './live/CatalogVideoPlayer';
import styles from './EntryShell.module.css';

type FeedItem = { id: number; owner_name?: string; owner_handle?: string; title?: string; body?: string; extra?: Record<string, unknown>; social?: { format?: string; media?: string; media_ids?: string[] }; created?: number };
type Spotlight = { mode?: string; title?: string; owner_name?: string; error?: string; playback_url?: string; poster_url?: string; source_type?: string };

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
const fallbackTicker: Array<[string, string]> = [['/live', 'Explore the live room'], ['/social?view=feed', 'Join the conversation'], ['/social?view=people', 'Find your people']];
const discoverMenuItems = [
  { href: '/', label: 'Discover', active: true },
  { href: '/live', label: 'Live room' },
  { href: '/social?view=feed', label: 'Social feed' },
  { href: '/social?view=reels', label: 'Reels' },
  { href: '/social?view=stories', label: 'Stories' },
  { href: '/social?view=people', label: 'People' },
  { href: '/social?view=polls', label: 'Polls' },
  { href: '/social?view=activity', label: 'Activity' },
  { href: '/social?view=messages', label: 'Messages' },
  { href: '/wallet', label: 'Wallet' },
];

export default function CityHome() {
  const router = useRouter();
  const session = useSirSession();
  const [latest, setLatest] = useState<FeedItem[] | null>(null);
  const [spotlight, setSpotlight] = useState<Spotlight | null>(null);

  useEffect(() => { const target = legacyRoute(window.location.hash); if (target) router.replace(target); }, [router]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/social/feed?view=all', { cache: 'no-store', credentials: 'include' })
      .then(response => (response.ok ? response.json() : { items: [] }))
      .then((body: { items?: FeedItem[] }) => { if (!cancelled) setLatest(body.items || []); })
      .catch(() => { if (!cancelled) setLatest([]); });
    return () => { cancelled = true; };
  }, []);

  // Provider-backed live status: immediate + 30 s, cleared on unmount (the original Discover cadence).
  useEffect(() => {
    let cancelled = false;
    const load = () => fetch('/api/live/spotlight', { cache: 'no-store' })
      .then(response => response.json().catch(() => ({ mode: 'unavailable' })))
      .then((body: Spotlight) => { if (!cancelled) setSpotlight(body); })
      .catch(() => { if (!cancelled) setSpotlight({ mode: 'unavailable' }); });
    void load();
    const id = window.setInterval(() => void load(), 30000);
    return () => { cancelled = true; window.clearInterval(id); };
  }, []);

  const onAir = spotlight?.mode === 'live';
  const featuredReplay = spotlight?.mode === 'catalog' && Boolean(spotlight.playback_url);
  const liveStatus = !spotlight ? 'CHECKING LIVE STATUS' : onAir ? 'ON AIR' : featuredReplay ? 'FEATURED REPLAY' : spotlight.mode === 'unavailable' ? 'UNAVAILABLE' : 'STANDBY';
  const liveCopy = !spotlight ? 'Checking the live room…' : onAir ? 'The live broadcast is on now. Enter the live room to watch.' : featuredReplay ? 'The live room is standing by. Playing a featured replay.' : spotlight.mode === 'unavailable' ? 'Live state is unavailable right now.' : 'No active Live Hub video is configured.';
  const tickerItems = latest && latest.length ? latest.slice(0, 8).map(item => [routeFor(item), excerpt(item.title || item.body, 70) || 'New on SIR. NETWORK'] as [string, string]) : fallbackTicker;
  const tickerSequence = Array.from({ length: Math.max(2, Math.ceil(12 / tickerItems.length)) }, () => tickerItems).flat();
  const renderTickerTrack = (hidden = false) => <div className={styles.tickerTrack} aria-hidden={hidden || undefined}>{tickerSequence.map(([href, label], index) => <Link key={`${hidden ? 'loop-' : ''}${href}-${index}`} href={href} tabIndex={hidden ? -1 : undefined}>{label}</Link>)}</div>;
  const networkRoutes = [
    { href: '/live', eyebrow: 'WATCH NOW', label: 'Live room', copy: 'Step into the room when the network is on air.' },
    { href: '/social?view=feed', eyebrow: 'KEEP UP', label: 'Social feed', copy: 'Catch the conversations, posts, and stories shaping the day.' },
    { href: '/social?view=people', eyebrow: 'MEET PEOPLE', label: 'People', copy: 'Find independent voices and creators worth following.' },
    { href: '/social?view=polls', eyebrow: 'HAVE YOUR SAY', label: 'Community pulse', copy: 'Vote in the app experience poll and leave your take in the comments.' },
  ];

  return (
    <>
      <SiteHeader session={session} menuItems={discoverMenuItems} />
      <main className={styles.wrap} id="main" tabIndex={-1}>
        <div className={styles.shell}>
          <div className={styles.kicker}><span><i className={styles.pulse} aria-hidden="true" />CULTURE IN MOTION</span><span>THE CITY OF CULTURE / 01</span></div>

          <div className={styles.ticker}>
            <div className={styles.tickerLabel}>{latest && latest.length ? 'LATEST' : 'EXPLORE'}</div>
            <div className={styles.tickerWindow} tabIndex={0} aria-label={latest && latest.length ? 'Latest published content' : 'Network destinations'}>
              <div className={styles.tickerLoop}>{renderTickerTrack()}{renderTickerTrack(true)}</div>
            </div>
          </div>

          <section className={styles.stage} aria-label="Founding personality">
            {/* sizes is the width the image is drawn at after object-fit: cover crops it (see .stageImage): a ~250px-tall
                band on phones and a ≥440px-tall stage on wider screens, so both are wider than their box. */}
            <img
              className={styles.stageImage}
              src="/assets/city-stage-1249.webp"
              srcSet="/assets/city-stage-640.webp 640w, /assets/city-stage-960.webp 960w, /assets/city-stage-1249.webp 1249w"
              sizes="(max-width: 520px) 495px, (max-width: 700px) calc(100vw - 26px), 912px"
              alt="Sir William G. McCray III, founding personality"
              width={1249}
              height={631}
              fetchPriority="high"
            />
            <span className={styles.index}>01 / SPOTLIGHT</span>
            <div className={styles.stageCopy}>
              <div className={styles.edition}>THE SIR NETWORK / FOUNDER</div>
              <h1>Culture.<br /><em>Unfiltered<span className="sir-dot">.</span></em></h1>
              <p>Independent voices. One network. Live, publish, connect, earn.</p>
              <div className={styles.row}>
                <Link className={`sir-btn sir-btn-rose ${styles.heroJoin}`} href="/live/join">JOIN LIVE</Link>
              </div>
            </div>
          </section>

          <section className={styles.launch} aria-labelledby="live-room-title">
            <div className={styles.launchCopy}>
              <div className={styles.launchHeading}><span className="sir-micro">SIR. NETWORK / THE LIVE ROOM</span><span className={styles.launchIndex}>01 / LIVE DISTRICT</span></div>
              <h2 id="live-room-title">Welcome to <em>SIR. NETWORK.</em></h2>
              <div className={styles.launchPerson}><span className={styles.personBadge}>WG</span><span><strong>Sir William G. McCray III</strong><small>Founding personality · Network host</small></span></div>
              <p className={styles.launchLead}>Welcome to the conversation. SIR. NETWORK is a fresh home for Black church news, culture, commentary, and the stories everyone is talking about — with a little secular spice, too. We are bringing the energy, the insight, and the fellowship together in one place.</p>
              <div className={styles.launchActions}>
                <Link className="sir-btn sir-btn-out" href="/live">Open the live room</Link>
                <Link className={styles.launchTextLink} href="/live">Browse replays <span aria-hidden="true">↗</span></Link>
              </div>
              <div className={styles.launchStats} aria-label="Live room features"><span><strong>LIVE + REPLAY</strong><small>Watch the moment or return anytime.</small></span><span><strong>ONE NETWORK</strong><small>Culture, commentary, and community.</small></span></div>
            </div>
            <aside className={styles.liveScreen} aria-live="polite">
              <div className={styles.liveTopline}><span className={styles.liveStatus}>{liveStatus}</span><span>STREAM PREVIEW</span></div>
              {featuredReplay ? <div className={`${styles.liveFrame} ${styles.catalogFrame}`} aria-label={`Watch ${spotlight?.title || 'featured replay'}`}>
                <CatalogVideoPlayer url={spotlight.playback_url!} sourceType={spotlight.source_type} title={spotlight.title || 'Featured replay'} />
                <span className={`${styles.liveMode} ${styles.catalogMode}`}>FEATURED REPLAY</span>
              </div> : <Link className={styles.liveFrame} href="/live" aria-label="Open the live room">
                <span className={styles.livePlaceholder}><span><strong>{onAir ? 'Live is happening now.' : 'Live is happening here.'}</strong><span>{liveCopy}</span></span></span>
                <span className={`${styles.liveMode} ${onAir ? styles.onAir : ''}`}>{onAir ? 'LIVE NOW' : 'LIVE SCREEN'}</span>
              </Link>}
              <div className={styles.liveCopy}><div><span className={styles.liveCopyLabel}>{onAir ? 'ON AIR NOW' : 'UP NEXT'}</span><strong>{spotlight?.title || 'The live room is standing by.'}</strong></div><span>{spotlight?.owner_name || 'SIR. NETWORK'}</span></div>
            </aside>
          </section>

          <div className={styles.districts}>
            <Link className={`${styles.sign} ${styles.signRose}`} href="/live"><small>01 / Live district</small><strong>The<br />live room.</strong></Link>
            <Link className={`${styles.sign} ${styles.signLime}`} href="/social?view=feed"><small>02 / Social strip</small><strong>The<br />social strip.</strong></Link>
            <Link className={`${styles.sign} ${styles.signPaper}`} href="/social?view=feed&compose=1"><small>03 / Create</small><strong>Own your<br />voice.</strong></Link>
          </div>

          <section className={`${styles.section} ${styles.discoverSection}`}>
            <div className={styles.sectionHead}><div><div className="sir-micro">01 / CULTURE WATCH</div><h2>Fresh from the network<span className="sir-dot">.</span></h2><p className={styles.sectionIntro}>A short, useful read on what people are publishing right now.</p></div><Link href="/social?view=feed">Open the feed</Link></div>
            {latest === null ? <p className="sir-muted" role="status">Loading the latest…</p> : latest.length ? (
              <div className={styles.latestList}>
                {latest.slice(0, 4).map(item => {
                  const title = cleanTitle(item.title || item.body);
                  return (
                    <Link className={styles.latestItem} key={item.id} href={routeFor(item)}>
                      <span className={styles.latestIndex}>{String(item.id).padStart(2, '0')}</span>
                      <span className={styles.latestMeta}><span className="sir-micro">{formatLabel(item)} / {item.owner_name || item.owner_handle || 'SIR. NETWORK'}</span><strong>{excerpt(title, 90) || 'Untitled'}</strong>{item.title && item.body ? <span className="sir-muted">{excerpt(item.body, 120)}</span> : null}</span>
                    </Link>
                  );
                })}
              </div>
            ) : (
              <div className={styles.empty}><p>Independent stories and conversations will appear here as members publish.</p><Link className="sir-btn sir-btn-small sir-btn-out" href="/social?view=feed">Open the feed</Link></div>
            )}
          </section>

          <section className={`${styles.section} ${styles.discoverSection}`} id="network">
            <div className={styles.sectionHead}><div><div className="sir-micro">02 / FIND YOUR ROOM</div><h2>Choose your next move<span className="sir-dot">.</span></h2></div></div>
            <div className={styles.routeGrid}>
              {networkRoutes.map(route => <Link className={styles.routeCard} key={route.href} href={route.href}><span className="sir-micro">{route.eyebrow}</span><strong>{route.label}</strong><span>{route.copy}</span></Link>)}
            </div>
          </section>
        </div>
        <SiteFooter />
      </main>
      <SiteNav active="discover" session={session} />
    </>
  );
}
