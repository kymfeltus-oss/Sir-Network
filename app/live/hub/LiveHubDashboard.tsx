'use client';

import { ArrowUpRight, CalendarDays, Play, Radio, RotateCw, Search, X } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import styles from './LiveHubDashboard.module.css';

type CatalogVideo = {
  id: number;
  title: string;
  category: string;
  description: string;
  thumbnailUrl: string;
  durationLabel: string;
  sourceType: 'mux' | 'youtube' | 'mp4' | 'hls';
  featured: boolean;
  publishedAt: number;
  createdAt: number;
};

type LiveStatus = 'checking' | 'live' | 'standby' | 'unknown';
type SortMode = 'newest' | 'oldest' | 'title-asc' | 'title-desc' | 'featured';

/* Published rows from live_catalog_videos (GET /api/live/catalog), refreshed in the background. */
const REFRESH_MS = 60_000;

/* Viewers see plain copy with the HTTP status; the server's own reason (which can be a raw database message) goes to
   the console for debugging only. */
async function readJson<T>(url: string, label: string) {
  let response: Response;
  try {
    response = await fetch(url, { cache: 'no-store' });
  } catch {
    throw new Error(`${label} (no connection).`);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { detail?: string; error?: string };
    console.warn(`[live hub] ${url} failed (HTTP ${response.status}):`, body.detail || body.error || 'no detail');
    throw new Error(`${label} (HTTP ${response.status}).`);
  }
  return response.json() as Promise<T>;
}

function ReplayArtwork({ thumbnailUrl, title }: { thumbnailUrl?: string; title: string }) {
  return <span className={styles.replayArtwork}>
    {thumbnailUrl ? <img src={thumbnailUrl} alt="" /> : <span className={styles.artworkMark}>{title.slice(0, 1)}</span>}
    <span className={styles.playCircle}><Play size={16} fill="currentColor" aria-hidden="true" /></span>
  </span>;
}

function publishedDate(seconds: number) {
  if (!seconds) return 'Date unavailable';
  return new Date(seconds * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function sortVideos(videos: CatalogVideo[], mode: SortMode) {
  return [...videos].sort((left, right) => {
    if (mode === 'title-asc' || mode === 'title-desc') {
      const result = left.title.localeCompare(right.title, undefined, { sensitivity: 'base' });
      return mode === 'title-asc' ? result : -result;
    }
    if (mode === 'featured') return Number(right.featured) - Number(left.featured) || right.publishedAt - left.publishedAt || right.id - left.id;
    const result = right.publishedAt - left.publishedAt || right.createdAt - left.createdAt || right.id - left.id;
    return mode === 'newest' ? result : -result;
  });
}

function CatalogCard({ video }: { video: CatalogVideo }) {
  return <Link className={styles.replayCard} href={`/live/stream?catalog=${encodeURIComponent(String(video.id))}`}>
    <ReplayArtwork thumbnailUrl={video.thumbnailUrl} title={video.title} />
    <span className={styles.cardBody}><span className={styles.cardTitle}>{video.title}</span><span className={styles.cardMeta}>{video.category} · {publishedDate(video.publishedAt)} · {video.durationLabel || video.sourceType.toUpperCase()}</span>{video.description ? <span className={styles.cardDetail}>{video.description}</span> : null}<span className={styles.watchLabel}>Watch replay <ArrowUpRight size={13} aria-hidden="true" /></span></span>
  </Link>;
}

function slug(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'replays';
}

export default function LiveHubDashboard() {
  // null until the first catalog response; never filled with stand-in rows.
  const [catalog, setCatalog] = useState<CatalogVideo[] | null>(null);
  const [catalogError, setCatalogError] = useState('');
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [liveStatus, setLiveStatus] = useState<LiveStatus>('checking');
  const [liveLocked, setLiveLocked] = useState(false);
  const [liveGateRank, setLiveGateRank] = useState(2);
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [sortMode, setSortMode] = useState<SortMode>('newest');

  const load = useCallback(async () => {
    setRefreshing(true);
    const [catalogResult, statusResult] = await Promise.allSettled([
      readJson<{ items?: CatalogVideo[] }>('/api/live/catalog', 'The catalog request failed'),
      readJson<{ isLive?: boolean; locked?: boolean; minTierRank?: number }>('/api/stream/status', 'The live status request failed'),
    ]);
    if (catalogResult.status === 'fulfilled') {
      if (Array.isArray(catalogResult.value.items)) {
        const next = catalogResult.value.items;
        setCatalog(current => current && current.length > 0 && next.length === 0 ? current : next);
        setCatalogError('');
        setLoadedAt(Date.now());
      } else {
        setCatalogError('The catalog response was invalid.');
      }
    } else {
      setCatalogError(catalogResult.reason instanceof Error ? catalogResult.reason.message : 'The catalog request failed.');
    }
    if (statusResult.status === 'fulfilled' && typeof statusResult.value.isLive === 'boolean') {
      setLiveStatus(statusResult.value.isLive ? 'live' : 'standby');
      setLiveLocked(statusResult.value.isLive === true && statusResult.value.locked === true);
      if (typeof statusResult.value.minTierRank === 'number') setLiveGateRank(statusResult.value.minTierRank);
    }
    setRefreshing(false);
  }, []);

  useEffect(() => {
    const first = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, [load]);

  const categories = useMemo(() => Array.from(new Set((catalog ?? []).map(video => video.category.trim() || 'Replays'))).sort((left, right) => left.localeCompare(right)), [catalog]);
  const filteredCatalog = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    const filtered = (catalog ?? []).filter(video => {
      const matchesCategory = categoryFilter === 'all' || (video.category.trim() || 'Replays') === categoryFilter;
      const haystack = `${video.title} ${video.category} ${video.description} ${video.sourceType}`.toLocaleLowerCase();
      return matchesCategory && (!needle || haystack.includes(needle));
    });
    return sortVideos(filtered, sortMode);
  }, [catalog, categoryFilter, query, sortMode]);
  const featured = useMemo(() => filteredCatalog.filter((video) => video.featured).slice(0, 3), [filteredCatalog]);
  // One row per category, preserving the active search and sort controls.
  const categoryRows = useMemo(() => {
    const groups = new Map<string, CatalogVideo[]>();
    for (const video of filteredCatalog) {
      const category = video.category.trim() || 'Replays';
      groups.set(category, [...(groups.get(category) ?? []), video]);
    }
    return Array.from(groups, ([label, items]) => ({ label, key: slug(label), items }));
  }, [filteredCatalog]);

  const societyLabel = liveGateRank >= 3 ? 'SIR Society Live: Founding Socialite Members Only' : liveGateRank === 1 ? 'SIR Society Live: Paid Socialite Members Only' : 'SIR Society Live: Premier and Founding Members Only';
  const statusText = liveLocked ? 'Society Live · members only' : liveStatus === 'live' ? 'Live now' : liveStatus === 'standby' ? 'Standby · replays available anytime' : liveStatus === 'unknown' ? 'Live status unavailable' : 'Checking live status…';
  const countText = catalog === null ? catalogError ? 'Unavailable' : 'Loading' : query || categoryFilter !== 'all' ? `${filteredCatalog.length} of ${catalog.length} published` : `${catalog.length} published`;
  const retryButton = <button className={styles.retryButton} type="button" onClick={() => void load()} disabled={refreshing}><RotateCw size={13} aria-hidden="true" /> {refreshing ? 'Retrying…' : 'Retry'}</button>;
  const clearFilters = () => { setQuery(''); setCategoryFilter('all'); setSortMode('newest'); };

  return <div className={styles.page}>
    <main className={styles.wrap}>
      <header className={styles.header}>
        <Link className={styles.backLink} href="/" aria-label="Back to SIR. NETWORK home">←</Link>
        <div><span className={styles.eyebrow}>SIR. NETWORK / LIVE</span><strong>LIVE HUB<span className="sir-dot">.</span></strong></div>
        <Link className={styles.liveButton} href="/live/stream"><Radio size={16} aria-hidden="true" /> Go to live stream <ArrowUpRight size={15} aria-hidden="true" /></Link>
      </header>

      <section className={styles.hero} aria-labelledby="live-hub-title">
        <div className={styles.heroCopy}>
          <div className={styles.heroSignal}><span className={styles.signalDot} aria-hidden="true" />{liveStatus === 'live' ? 'ON AIR NOW' : 'LIVE HUB / WATCH THE MOMENT'}<span className={styles.signalRule} aria-hidden="true" /></div>
          <span className={styles.eyebrow}>REPLAY DASHBOARD</span>
          <h1 id="live-hub-title">The city, <em>on demand</em><span className="sir-dot">.</span></h1>
          <p>Find a previous stream, revisit a conversation, or jump into the room when we are live.</p>
          <div className={styles.heroActions}><Link className={styles.primaryButton} href={liveLocked ? '/society' : '/live/stream'}>{liveLocked ? 'Open SIR Society' : liveStatus === 'live' ? 'Join the live stream' : 'Open live stream'} <ArrowUpRight size={16} aria-hidden="true" /></Link><span className={`${styles.status} ${liveStatus === 'live' ? styles.statusLive : ''}`} role="status"><span aria-hidden="true" />{statusText}</span></div>
          {liveLocked ? <Link className={styles.lockedCard} href="/society"><strong>{societyLabel}</strong><span>Membership unlocks the live broadcast.</span></Link> : null}
          <div className={styles.heroTags} aria-label="Live Hub features"><span>LIVE WHEN IT HAPPENS</span><span>REPLAY ANYTIME</span><span>SEARCH + SORT</span></div>
        </div>
        <div className={styles.heroArt}>
          <span className={styles.heroArtTopline}>SIR. NETWORK / LIVE</span>
          <div className={styles.heroArtFrame}><img src="/assets/founder.webp" alt="Sir William G. McCray III" /></div>
          <span className={styles.heroArtStamp}>WATCH<br />BACK</span>
          <span className={styles.heroArtLabel}>SIR. NETWORK / FOUNDER</span>
        </div>
      </section>

      {catalogError && catalog !== null ? <div className={styles.refreshNotice} role="status"><span>{catalogError} Showing the library as it was{loadedAt ? ` at ${new Date(loadedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}.</span>{retryButton}</div> : null}

      {catalog !== null ? <section className={styles.librarySection} aria-labelledby="browse-library-title">
        <div className={styles.sectionHeader}><div><span className={styles.eyebrow}>LIVE HUB LIBRARY</span><h2 id="browse-library-title">Browse the library<span className="sir-dot">.</span></h2></div><span className={styles.count}>{countText}</span></div>
        <div className={styles.libraryToolbar} role="search">
          <label className={styles.searchField}><Search size={16} aria-hidden="true" /><span className={styles.srOnly}>Search videos</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search title, topic, category…" /></label>
          <label className={styles.selectField}><span className={styles.srOnly}>Filter by category</span><select value={categoryFilter} onChange={event => setCategoryFilter(event.target.value)}><option value="all">All categories</option>{categories.map(category => <option key={category} value={category}>{category}</option>)}</select></label>
          <label className={styles.selectField}><span className={styles.srOnly}>Sort videos</span><select value={sortMode} onChange={event => setSortMode(event.target.value as SortMode)}><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="title-asc">Title A–Z</option><option value="title-desc">Title Z–A</option><option value="featured">Featured first</option></select></label>
          {query || categoryFilter !== 'all' || sortMode !== 'newest' ? <button className={styles.clearButton} type="button" onClick={clearFilters}><X size={14} aria-hidden="true" /> Clear</button> : null}
        </div>
      </section> : null}

      {catalog === null ? <section className={styles.librarySection} aria-labelledby="library-state-title" aria-busy={!catalogError}>
        <div className={styles.sectionHeader}><div><span className={styles.eyebrow}>LIVE HUB LIBRARY</span><h2 id="library-state-title">Replays<span className="sir-dot">.</span></h2></div><span className={styles.count}>{countText}</span></div>
        {catalogError
          ? <div className={styles.stateCard} role="alert"><strong>The replay library is unavailable right now.</strong><span>{catalogError}</span>{retryButton}</div>
          : <div className={styles.stateCard} role="status"><strong>Loading the replay library…</strong></div>}
      </section> : catalog.length === 0 ? <section className={styles.librarySection} aria-labelledby="library-state-title">
        <div className={styles.sectionHeader}><div><span className={styles.eyebrow}>LIVE HUB LIBRARY</span><h2 id="library-state-title">Replays<span className="sir-dot">.</span></h2></div><span className={styles.count}>{countText}</span></div>
        <div className={styles.stateCard} role="status"><strong>No replays have been published yet.</strong><span>Recorded broadcasts appear here as soon as they are published to the Live Hub.</span><Link href="/live/stream">Go to the live room <ArrowUpRight size={13} aria-hidden="true" /></Link></div>
      </section> : filteredCatalog.length === 0 ? <section className={styles.librarySection} aria-labelledby="library-state-title">
        <div className={styles.stateCard} role="status"><strong>No videos match those filters.</strong><span>Try another keyword or browse all categories.</span><button className={styles.retryButton} type="button" onClick={clearFilters}>Clear filters</button></div>
      </section> : <>
        {featured.length ? <section className={styles.librarySection} aria-labelledby="featured-title">
          <div className={styles.sectionHeader}><div><span className={styles.eyebrow}>START HERE</span><h2 id="featured-title">Featured replays<span className="sir-dot">.</span></h2></div><span className={styles.count}>{countText}</span></div>
          <div className={styles.featuredGrid}>{featured.map((video) => <CatalogCard key={video.id} video={video} />)}</div>
        </section> : null}
        {categoryRows.map((row) => <section className={styles.librarySection} key={row.key} aria-labelledby={`category-${row.key}-title`}>
          <div className={styles.sectionHeader}><div><span className={styles.eyebrow}>LIVE HUB LIBRARY</span><h2 id={`category-${row.key}-title`}>{row.label}<span className="sir-dot">.</span></h2></div><span className={styles.count}>{row.items.length} {row.items.length === 1 ? 'replay' : 'replays'}</span></div>
          <div className={styles.replayGrid}>{row.items.map((video) => <CatalogCard key={video.id} video={video} />)}</div>
        </section>)}
      </>}

      <footer className={styles.footer}><CalendarDays size={16} aria-hidden="true" /><span>New recordings are organized here by category after they are published to the Live Hub catalog.</span><Link href="/live/stream">Back to the live room <ArrowUpRight size={13} aria-hidden="true" /></Link></footer>
    </main>
  </div>;
}
