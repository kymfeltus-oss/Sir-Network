'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { SiteFooter, SiteHeader, SiteNav, type SiteBrandLogo, type SiteMenuItem } from './_sir/SiteShell';
import { useSirSession } from './_sir/session';
import CatalogVideoPlayer from './live/CatalogVideoPlayer';
import styles from './EntryShell.module.css';

type FeedItem = { id: number; owner_name?: string; owner_handle?: string; title?: string; body?: string; extra?: Record<string, unknown>; social?: { format?: string; media?: string; media_ids?: string[] }; created?: number };
type Channel = { id: number; name: string; handle: string; bio?: string; category?: string; followers?: number };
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

function mediaUrl(id: unknown) { const value = String(id || ''); return value.startsWith('http') || value.startsWith('/') ? value : `/api/social/media/${encodeURIComponent(value)}`; }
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
  { href: '/social?view=reels', label: 'Reels' },
  { href: '/social?view=stories', label: 'Stories' },
  { href: '/social?view=people', label: 'People' },
];
const discoverBrandLogo: SiteBrandLogo = { src: '/assets/sir-network-gold-crown-logo.webp', width: 1536, height: 1024 };

const fallbackTicker: Array<[string, string]> = [['/live', 'Explore the live room'], ['/social?view=feed', 'Join the conversation'], ['/social?view=people', 'Find your people']];

export default function CityHome() {
  const router = useRouter();
  const session = useSirSession();
  const [latest, setLatest] = useState<FeedItem[] | null>(null);
  const [channels, setChannels] = useState<Channel[] | null>(null);
  const [spotlight, setSpotlight] = useState<Spotlight | null>(null);

  useEffect(() => { const target = legacyRoute(window.location.hash); if (target) router.replace(target); }, [router]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/social/feed?view=all', { cache: 'no-store', credentials: 'include' })
      .then(response => (response.ok ? response.json() : { items: [] }))
      .then((body: { items?: FeedItem[] }) => { if (!cancelled) setLatest(body.items || []); })
      .catch(() => { if (!cancelled) setLatest([]); });
    fetch('/api/discovery', { cache: 'no-store', credentials: 'include' })
      .then(response => (response.ok ? response.json() : { channels: [] }))
      .then((body: { channels?: Channel[] }) => { if (!cancelled) setChannels(body.channels || []); })
      .catch(() => { if (!cancelled) setChannels([]); });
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
  const catalogPreview = spotlight?.mode === 'catalog' && Boolean(spotlight.playback_url);
  const liveStatus = !spotlight ? 'CHECKING LIVE STATUS' : onAir ? 'ON AIR' : catalogPreview ? 'CATALOG PREVIEW' : spotlight.mode === 'unavailable' ? 'UNAVAILABLE' : 'STANDBY';
  const liveCopy = !spotlight ? 'Checking the live room…' : onAir ? 'The live broadcast is on now. Enter the live room to watch.' : catalogPreview ? 'The live room is standing by. Playing the featured Live Hub catalog video.' : spotlight.mode === 'unavailable' ? 'Live state is unavailable right now.' : 'No active Live Hub video is configured.';
  const tickerItems = latest && latest.length ? latest.slice(0, 8).map(item => [routeFor(item), excerpt(item.title || item.body, 70) || 'New on SIR. NETWORK'] as [string, string]) : fallbackTicker;
  const renderTickerTrack = (hidden = false) => <div className={styles.tickerTrack} aria-hidden={hidden || undefined}>{tickerItems.map(([href, label], index) => <Link key={`${hidden ? 'loop-' : ''}${href}-${index}`} href={href} tabIndex={hidden ? -1 : undefined}>{label}</Link>)}</div>;
  const venues: Array<[string, string]> = [
    ['/social?view=feed', 'The Social Strip'], ['/social?view=people', 'People'], ['/social?view=messages', 'Messages'], ['/social?view=activity', 'Activity'],
    ['/social?view=stories', 'Stories'], ['/social?view=reels', 'Reels'], ['/live', 'The live room'],
  ];

  return (
    <>
      <SiteHeader session={session} menuItems={discoverMenuItems} brandLogo={discoverBrandLogo} accountInMenu />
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
                <Link className="sir-btn sir-btn-lime" href="/social?view=feed">Join the conversation</Link>
                <Link className="sir-btn sir-btn-out" href="/live">Explore live</Link>
                <Link className="sir-btn sir-btn-rose" href="/live/join">JOIN LIVE</Link>
              </div>
            </div>
          </section>

          <section className={styles.launch} aria-labelledby="live-room-title">
            <div className={styles.launchCopy}>
              <span className="sir-micro">SIR. NETWORK / THE LIVE ROOM</span>
              <h2 id="live-room-title">Welcome to SIR. NETWORK.</h2>
              <p><strong>Sir William G. McCray III</strong> / Founding personality</p>
              <p className={styles.launchLead}>Welcome to the conversation. SIR. NETWORK is a fresh home for Black church news, culture, commentary, and the stories everyone is talking about — with a little secular spice, too. We are bringing the energy, the insight, and the fellowship together in one place.</p>
              <div className={styles.row}>
                <Link className="sir-btn sir-btn-lime" href="/live">Enter the live room</Link>
                <Link className={`sir-btn sir-btn-rose ${styles.liveJoin}`} href="/live/join">Join live</Link>
              </div>
            </div>
            <aside className={styles.liveScreen} aria-live="polite">
              <div className={styles.liveTopline}><span className={styles.liveStatus}>{liveStatus}</span><span>SIR. NETWORK</span></div>
              {catalogPreview ? <div className={styles.liveFrame} aria-label={`Preview ${spotlight?.title || 'Live Hub catalog video'}`}>
                <CatalogVideoPlayer url={spotlight.playback_url!} sourceType={spotlight.source_type} title={spotlight.title || 'Live Hub catalog video'} />
                <span className={`${styles.liveMode} ${styles.catalogMode}`}>CATALOG PREVIEW</span>
              </div> : <Link className={styles.liveFrame} href="/live" aria-label="Open the live room">
                <span className={styles.livePlaceholder}><span><strong>{onAir ? 'Live is happening now.' : 'Live is happening here.'}</strong><span>{liveCopy}</span></span></span>
                <span className={`${styles.liveMode} ${onAir ? styles.onAir : ''}`}>{onAir ? 'LIVE NOW' : 'LIVE SCREEN'}</span>
              </Link>}
              <div className={styles.liveCopy}><strong>{spotlight?.title || 'The live room is standing by.'}</strong><span>{spotlight?.owner_name || 'SIR. NETWORK'}</span></div>
            </aside>
          </section>

          <div className={styles.districts}>
            <Link className={`${styles.sign} ${styles.signRose}`} href="/live"><small>01 / Live district</small><strong>The<br />live room.</strong></Link>
            <Link className={`${styles.sign} ${styles.signLime}`} href="/social?view=feed"><small>02 / Social strip</small><strong>The<br />social strip.</strong></Link>
            <Link className={`${styles.sign} ${styles.signPaper}`} href="/social?view=feed&compose=1"><small>03 / Create</small><strong>Own your<br />voice.</strong></Link>
          </div>

          <section className={styles.section}>
            <div className={styles.sectionHead}><div><div className="sir-micro">01 / CULTURE WATCH</div><h2>The latest<span className="sir-dot">.</span></h2></div><Link href="/social?view=feed">View all</Link></div>
            {latest === null ? <p className="sir-muted" role="status">Loading the latest…</p> : latest.length ? (
              <div className={styles.records}>
                {latest.slice(0, 6).map(item => {
                  const image = imageOf(item);
                  const title = cleanTitle(item.title || item.body);
                  return (
                    <Link className={styles.record} key={item.id} href={routeFor(item)}>
                      {image ? <img loading="lazy" src={image} alt="" onError={(event) => { event.currentTarget.style.display = 'none'; event.currentTarget.parentElement?.classList.add(styles.recordImageFailed); }} /> : null}
                      <div className={styles.recordBody}>
                        <span className="sir-micro">{formatLabel(item)} /{item.owner_name || item.owner_handle || 'SIR. NETWORK'}</span>
                        <h3>{excerpt(title, 80) || 'Untitled'}<span className="sir-dot">.</span></h3>
                        {item.title && item.body ? <span className="sir-muted">{excerpt(item.body, 90)}</span> : null}
                      </div>
                    </Link>
                  );
                })}
              </div>
            ) : (
              <div className={styles.empty}><p>Independent stories and conversations will appear here as members publish.</p><Link className="sir-btn sir-btn-small sir-btn-out" href="/social?view=feed">Open the feed</Link></div>
            )}
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHead}><div><div className="sir-micro">02 / CREATOR AVENUE</div><h2>New voices<span className="sir-dot">.</span></h2></div><Link href="/social?view=people">View all</Link></div>
            {channels === null ? <p className="sir-muted" role="status">Loading creators…</p> : channels.length ? (
              <div className={styles.grid}>
                {channels.slice(0, 8).map(channel => (
                  <div className={styles.panel} key={channel.id}>
                    <span className="sir-micro">{channel.category || 'Culture'} / CREATOR</span>
                    <h3>{channel.name}</h3>
                    <p className="sir-muted">@{channel.handle} · {Number(channel.followers || 0)} followers</p>
                    {channel.bio ? <p>{channel.bio}</p> : null}
                    <div className={styles.row}><Link className="sir-btn sir-btn-small" href="/social?view=people">Find on Social</Link></div>
                  </div>
                ))}
              </div>
            ) : (
              <div className={styles.empty}><p>Build your own independent voice on SIR. NETWORK.</p><Link className="sir-btn sir-btn-small sir-btn-lime" href="/social?view=feed&compose=1">Get started</Link></div>
            )}
          </section>

          <section className={styles.section} id="network">
            <div className={styles.sectionHead}><div><div className="sir-micro">03 / THE NETWORK</div><h2>Explore the city<span className="sir-dot">.</span></h2></div></div>
            <div className={styles.venues}>
              {venues.map(([href, label], index) => <Link className={styles.venue} key={href} href={href}><span>{String(index + 1).padStart(2, '0')}</span>{label}</Link>)}
            </div>
          </section>
        </div>
        <SiteFooter />
      </main>
      <SiteNav active="discover" session={session} />
    </>
  );
}
