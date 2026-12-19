'use client';

import { ArrowUpRight, CalendarDays, Play, Radio, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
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
};

type PlaceholderReplay = {
  id: string;
  title: string;
  category: string;
  detail: string;
  duration: string;
  tone: 'lime' | 'rose' | 'gold' | 'blue';
};

const placeholderReplays: PlaceholderReplay[] = [
  { id: 'city-conversations', title: 'City Conversations', category: 'Culture', detail: 'A roundtable on the people and ideas moving the city forward.', duration: '42 min', tone: 'lime' },
  { id: 'sunday-service', title: 'Sunday Service Replay', category: 'Gospel', detail: 'A full community worship experience, ready to revisit.', duration: '1 hr 18 min', tone: 'rose' },
  { id: 'community-briefing', title: 'Community Briefing', category: 'Church News', detail: 'The latest updates, announcements, and local voices.', duration: '28 min', tone: 'gold' },
  { id: 'night-market', title: 'Night Market Live', category: 'Culture', detail: 'Music, food, and neighborhood energy after dark.', duration: '56 min', tone: 'blue' },
  { id: 'founder-session', title: 'Founder Session', category: 'Conversations', detail: 'An honest conversation about building with purpose.', duration: '35 min', tone: 'gold' },
  { id: 'week-in-review', title: 'The Week in Review', category: 'News', detail: 'A quick, clear look at what shaped the week.', duration: '24 min', tone: 'lime' },
];

const placeholderRows = [
  { key: 'culture', label: 'Culture & community', items: placeholderReplays.slice(0, 3) },
  { key: 'conversations', label: 'Conversations worth replaying', items: placeholderReplays.slice(3) },
];

async function readJson<T>(url: string) {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${response.status}`);
  return response.json() as Promise<T>;
}

function ReplayArtwork({ tone, thumbnailUrl, title }: { tone?: PlaceholderReplay['tone']; thumbnailUrl?: string; title: string }) {
  return <span className={`${styles.replayArtwork} ${tone ? styles[tone] : ''}`}>
    {thumbnailUrl ? <img src={thumbnailUrl} alt="" /> : <span className={styles.artworkMark}>{title.slice(0, 1)}</span>}
    <span className={styles.playCircle}><Play size={16} fill="currentColor" aria-hidden="true" /></span>
  </span>;
}

function PlaceholderCard({ replay, selected, onSelect }: { replay: PlaceholderReplay; selected: boolean; onSelect: () => void }) {
  return <button className={`${styles.replayCard} ${selected ? styles.selectedCard : ''}`} type="button" onClick={onSelect} aria-pressed={selected}>
    <ReplayArtwork tone={replay.tone} title={replay.title} />
    <span className={styles.cardBody}><span className={styles.cardTitle}>{replay.title}</span><span className={styles.cardMeta}>{replay.category} · {replay.duration}</span><span className={styles.cardDetail}>{replay.detail}</span><span className={styles.comingSoon}>Replay coming soon</span></span>
  </button>;
}

function CatalogCard({ video }: { video: CatalogVideo }) {
  return <Link className={styles.replayCard} href={`/live?catalog=${encodeURIComponent(String(video.id))}`}>
    <ReplayArtwork thumbnailUrl={video.thumbnailUrl} title={video.title} />
    <span className={styles.cardBody}><span className={styles.cardTitle}>{video.title}</span><span className={styles.cardMeta}>{video.category} · {video.durationLabel || video.sourceType.toUpperCase()}</span><span className={styles.cardDetail}>{video.description || 'A published Live Hub replay.'}</span><span className={styles.watchLabel}>Watch replay <ArrowUpRight size={13} aria-hidden="true" /></span></span>
  </Link>;
}

export default function LiveHubDashboard() {
  const [catalog, setCatalog] = useState<CatalogVideo[]>([]);
  const [isLive, setIsLive] = useState(false);
  const [selectedPlaceholder, setSelectedPlaceholder] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      readJson<{ items?: CatalogVideo[] }>('/api/live/catalog').catch(() => ({ items: [] })),
      readJson<{ isLive?: boolean }>('/api/stream/status').catch(() => ({ isLive: false })),
    ]).then(([catalogBody, statusBody]) => {
      if (cancelled) return;
      setCatalog(Array.isArray(catalogBody.items) ? catalogBody.items : []);
      setIsLive(Boolean(statusBody.isLive));
    });
    return () => { cancelled = true; };
  }, []);

  const featured = useMemo(() => catalog.filter((video) => video.featured).slice(0, 3), [catalog]);
  const featuredPlaceholders = featured.length ? placeholderReplays.slice(0, Math.max(0, 3 - featured.length)) : placeholderReplays.slice(0, 3);
  const selectedReplay = placeholderReplays.find((replay) => replay.id === selectedPlaceholder);

  return <div className={styles.page}>
    <main className={styles.wrap}>
      <header className={styles.header}>
        <Link className={styles.backLink} href="/" aria-label="Back to SIR. NETWORK home">←</Link>
        <div><span className={styles.eyebrow}>SIR. NETWORK / LIVE</span><strong>LIVE HUB<span className="sir-dot">.</span></strong></div>
        <Link className={styles.liveButton} href="/live"><Radio size={16} aria-hidden="true" /> Go to live stream <ArrowUpRight size={15} aria-hidden="true" /></Link>
      </header>

      <section className={styles.hero} aria-labelledby="live-hub-title">
        <div className={styles.heroCopy}><span className={styles.eyebrow}>REPLAY DASHBOARD</span><h1 id="live-hub-title">The city, on demand<span className="sir-dot">.</span></h1><p>Find a previous stream, revisit a conversation, or jump into the room when we are live.</p><div className={styles.heroActions}><Link className={styles.primaryButton} href="/live">{isLive ? 'Join the live stream' : 'Open live stream'} <ArrowUpRight size={16} aria-hidden="true" /></Link><span className={`${styles.status} ${isLive ? styles.statusLive : ''}`}><span aria-hidden="true" />{isLive ? 'Live now' : 'Standby · replays available anytime'}</span></div></div>
        <div className={styles.heroArt} aria-hidden="true"><Sparkles size={30} /><span>WATCH<br />BACK</span><small>SELECT · PLAY · REPEAT</small></div>
      </section>

      <section className={styles.librarySection} aria-labelledby="featured-title">
        <div className={styles.sectionHeader}><div><span className={styles.eyebrow}>START HERE</span><h2 id="featured-title">Featured replays<span className="sir-dot">.</span></h2></div><span className={styles.count}>{catalog.length ? `${catalog.length} published` : 'Placeholders'}</span></div>
        <div className={styles.featuredGrid}>
          {featured.map((video) => <CatalogCard key={video.id} video={video} />)}
          {featuredPlaceholders.map((replay) => <PlaceholderCard key={replay.id} replay={replay} selected={selectedPlaceholder === replay.id} onSelect={() => setSelectedPlaceholder(replay.id)} />)}
        </div>
        {selectedReplay ? <div className={styles.selectionNotice} role="status"><strong>{selectedReplay.title}</strong><span>This replay placeholder is selected. Its recorded video will be connected here when the archive is published.</span><Link href="/live">Go to live stream <ArrowUpRight size={13} aria-hidden="true" /></Link></div> : null}
      </section>

      {catalog.length ? <section className={styles.librarySection} aria-labelledby="published-title"><div className={styles.sectionHeader}><div><span className={styles.eyebrow}>LIVE HUB LIBRARY</span><h2 id="published-title">Published live streams<span className="sir-dot">.</span></h2></div><span className={styles.count}>{catalog.length} available</span></div><div className={styles.replayGrid}>{catalog.map((video) => <CatalogCard key={video.id} video={video} />)}</div></section> : null}

      {placeholderRows.map((row) => <section className={styles.librarySection} key={row.key} aria-labelledby={`${row.key}-title`}><div className={styles.sectionHeader}><div><span className={styles.eyebrow}>LIVE HUB LIBRARY</span><h2 id={`${row.key}-title`}>{row.label}<span className="sir-dot">.</span></h2></div><span className={styles.count}>{row.items.length} selections</span></div><div className={styles.replayGrid}>{row.items.map((replay) => <PlaceholderCard key={replay.id} replay={replay} selected={selectedPlaceholder === replay.id} onSelect={() => setSelectedPlaceholder(replay.id)} />)}</div></section>)}

      <footer className={styles.footer}><CalendarDays size={16} aria-hidden="true" /><span>New recordings will be organized here after they are published to the Live Hub catalog.</span><Link href="/live">Back to the live room <ArrowUpRight size={13} aria-hidden="true" /></Link></footer>
    </main>
  </div>;
}
