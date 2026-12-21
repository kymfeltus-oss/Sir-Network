'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import styles from './DiscoverReplays.module.css';

/** A published row of the Live Hub replay library (GET /api/live/catalog, managed in /admin). */
type Replay = {
  id: number;
  title: string;
  category: string;
  thumbnailUrl: string;
  durationLabel: string;
  featured: boolean;
  publishedAt: number;
  createdAt: number;
};

const SHELF_SIZE = 6;
const CHANNEL = 'SIR. NETWORK';
const CROWN = '/assets/sir-network-gold-crown-logo.webp';

const watchHref = (replay: Replay) => `/live/stream?catalog=${encodeURIComponent(String(replay.id))}`;
/** What a screen reader hears for a card: the title first, then the kind of replay, its date and its length. */
function watchLabel(replay: Replay) {
  return [`Watch the replay: ${replay.title}`, replay.featured ? 'featured' : '', whenLabel(replay.publishedAt), replay.durationLabel].filter(Boolean).join(', ');
}

/** Newest first: by publish date, then when it was added. */
function newestFirst(left: Replay, right: Replay) {
  return (right.publishedAt || 0) - (left.publishedAt || 0) || (right.createdAt || 0) - (left.createdAt || 0) || right.id - left.id;
}

/** "Today", "Yesterday", "3 days ago", then a short date ("Aug 23", with the year when it isn't this year). */
function whenLabel(seconds: number) {
  if (!seconds) return '';
  const date = new Date(seconds * 1000);
  const today = new Date();
  const days = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) });
}

/** The saved thumbnail, then YouTube's always-present hqdefault for the same video, then the SIR crown. */
function thumbnailCandidates(url: string) {
  const candidates = url ? [url] : [];
  const youtubeId = url.match(/(?:ytimg\.com|youtube\.com)\/vi(?:_webp)?\/([\w-]{11})\//)?.[1];
  const fallback = youtubeId ? `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg` : '';
  if (fallback && fallback !== url) candidates.push(fallback);
  return candidates;
}

function Thumbnail({ replay, priority = false }: { replay: Replay; priority?: boolean }) {
  const candidates = thumbnailCandidates(String(replay.thumbnailUrl || ''));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => setAttempt(0), [replay.thumbnailUrl]);
  const src = candidates[attempt];
  const when = whenLabel(replay.publishedAt);
  return <span className={styles.thumb}>
    {src
      ? <img src={src} alt="" loading={priority ? undefined : 'lazy'} decoding="async" onError={() => setAttempt(current => current + 1)}
        // A missing YouTube size comes back as a 120×90 grey placeholder (not an error): treat it as missing too.
        onLoad={event => { if (/ytimg\.com|youtube\.com/.test(src) && event.currentTarget.naturalWidth <= 120) setAttempt(current => current + 1); }} />
      : <span className={styles.thumbMark} aria-hidden="true"><img src={CROWN} alt="" /></span>}
    <span className={`${styles.badge} ${replay.featured ? styles.badgeFeatured : ''}`}><i aria-hidden="true" />{replay.featured ? 'Featured' : 'Replay'}</span>
    {when ? <span className={styles.stamp}>{when}</span> : null}
    {replay.durationLabel ? <span className={`${styles.stamp} ${styles.stampEnd}`}>{replay.durationLabel}</span> : null}
  </span>;
}

function Channel() {
  return <span className={styles.avatar} aria-hidden="true"><img src={CROWN} alt="" /></span>;
}

/**
 * Past streams on Discover: the newest replay large, then a shelf of the next ones (a swipeable row on phones).
 * Each opens the replay in the live room. The section is left out when the library is empty or unavailable.
 */
export default function DiscoverReplays() {
  const [replays, setReplays] = useState<Replay[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/live/catalog', { cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error(`Replay catalog request failed (${response.status}).`);
        return response.json() as Promise<{ items?: Replay[] }>;
      })
      .then(body => {
        if (cancelled || !Array.isArray(body.items)) return;
        const next = body.items.filter(item => Number(item.id) > 0 && item.title).sort(newestFirst);
        setReplays(current => current && current.length > 0 && next.length === 0 ? current : next);
      })
      .catch(() => { /* Keep the last rendered replay shelf during a transient API failure. */ });
    return () => { cancelled = true; };
  }, []);

  if (replays && !replays.length) return null;
  const [hero, ...rest] = replays || [];
  const shelf = rest.slice(0, SHELF_SIZE);

  return <section className={styles.section} aria-labelledby="replays-title">
    <div className={styles.head}>
      <div><h2 id="replays-title">Past streams<span className="sir-dot">.</span></h2><p className={styles.dek}>Catch up on what you missed in the live room.</p></div>
      <Link href="/live/hub">All replays</Link>
    </div>
    {!hero ? <p className="sir-muted" role="status">Loading past streams…</p> : <>
      <Link className={styles.hero} href={watchHref(hero)} aria-label={watchLabel(hero)}>
        <Thumbnail replay={hero} priority />
        <span className={styles.heroText}>
          <span className={styles.heroKicker}>Latest replay{hero.category ? ` · ${hero.category}` : ''}</span>
          <strong className={styles.heroTitle}>{hero.title}</strong>
          <span className={styles.byline}><Channel /><span><b>{CHANNEL}</b><small>Replay library</small></span></span>
          <span className={`sir-btn sir-btn-rose ${styles.watch}`}>Watch replay</span>
        </span>
      </Link>
      {shelf.length ? <ul className={styles.shelf} aria-label="More past streams">
        {shelf.map(replay => <li key={replay.id}>
          <Link className={styles.card} href={watchHref(replay)} aria-label={watchLabel(replay)}>
            <Thumbnail replay={replay} />
            <span className={styles.cardBody}>
              <Channel />
              <span className={styles.cardText}>
                <strong>{replay.title}</strong>
                <span className={styles.channel}>{CHANNEL}</span>
                {replay.category ? <span className={styles.tag}>{replay.category}</span> : null}
              </span>
            </span>
          </Link>
        </li>)}
      </ul> : null}
    </>}
  </section>;
}
