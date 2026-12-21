'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { wearableFor } from '../../../lib/live/wearables';
import { TAKEOVER_MIN_COINS } from './giftTiers';
import type { LiveGiftItem, LiveReactionItem } from './useLiveFeed';
import WearableGift, { WEARABLE_MS } from './WearableGift';
import styles from './LiveOverlay.module.css';

type Visual = { id: string; event: LiveGiftItem; kind: 'trail' | 'mid' | 'combo'; drift: number; delay: number };
/* A floating reaction. Each one gets its own start offset, sway direction and size, tilt, rise height and duration, so
   a run of reactions flows up as a loose stream instead of a single file. */
type Heart = { id: string; glyph: string; x: number; dir: 1 | -1; sway: number; tilt: number; rise: number; duration: number; delay: number };
/* A gift that has the screen to itself for a moment: the centre card (high tier), the full-screen takeover
   (1,000+ coins) or a wearable worn on the streamer's head (lib/live/wearables.ts). They share one first-in,
   first-out queue so they never overlap. */
type Spotlight = { event: LiveGiftItem; kind: 'card' | 'takeover' | 'wearable' };

const CARD_MS = 5_200;
const TAKEOVER_MS = 6_400;
/* Beyond this many waiting, further spotlights are skipped; their banner still shows. */
const MAX_QUEUED = 10;
/* Fixed confetti layout (no randomness in render): horizontal position, delay and colour per piece. */
const CONFETTI = Array.from({ length: 18 }, (_, index) => ({
  x: Math.round(((index * 37) % 100) * 0.94 + 3),
  delay: (index * 131) % 900,
  color: ['#d8fa82', '#ff4168', '#ffffff'][index % 3],
}));

function Asset({ event, className }: { event: LiveGiftItem; className?: string }) {
  if (event.assetType === 'unicode') return <span className={className} aria-hidden="true">{event.assetValue || event.fallbackEmoji}</span>;
  const source = event.assetValue.startsWith('/') || event.assetValue.startsWith('https://') ? event.assetValue : '';
  return source ? <img className={className} src={source} alt="" /> : <span className={className} aria-hidden="true">{event.fallbackEmoji}</span>;
}

function reactionGlyph(reaction: string) {
  return ({ like: '👍', heart: '❤', fire: '🔥', clap: '👏', wow: '🤯' } as Record<string, string>)[reaction] || '❤';
}

/* Reactions arrive in batches, one per feed poll (about every 1.8 s). Their launches are spread across this window so
   the stream keeps flowing between polls. */
const REACTION_SPREAD_MS = 1_600;
const MAX_HEARTS = 36;

function reactionDelay(index: number, count: number) {
  const spacing = Math.min(220, REACTION_SPREAD_MS / Math.max(1, count));
  return Math.round(index * spacing + Math.random() * 90);
}

function floatingHeart(id: string, glyph: string, delay: number): Heart {
  return {
    id,
    glyph,
    x: Math.round(Math.random() * 20 - 14),
    dir: Math.random() < 0.5 ? -1 : 1,
    sway: Math.round((0.8 + Math.random() * 0.4) * 100) / 100,
    tilt: Math.round((0.7 + Math.random() * 0.3) * 100) / 100,
    rise: 280 + Math.round(Math.random() * 80),
    duration: 2400 + Math.round(Math.random() * 800),
    delay,
  };
}

const giftKey = (event: LiveGiftItem) => `gift:${event.clientRequestId || event.id}`;
const reactionKey = (reaction: LiveReactionItem) => `reaction:${reaction.id}`;

/* `ready` is the feed's `loaded` flag. The first real snapshot is the room's history (up to 30 gifts and 10 seconds of
   reactions sent before this viewer arrived): it is marked seen without animating, so only what happens after the
   viewer joins plays. */
export default function GiftAnimationLayer({ gifts, reactions, ready }: { gifts: LiveGiftItem[]; reactions: LiveReactionItem[]; ready: boolean }) {
  const [visuals, setVisuals] = useState<Visual[]>([]);
  const [hearts, setHearts] = useState<Heart[]>([]);
  const [banner, setBanner] = useState<LiveGiftItem | null>(null);
  const [spotlight, setSpotlight] = useState<Spotlight | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const seen = useRef(new Set<string>());
  const primed = useRef(false);
  const queue = useRef<Spotlight[]>([]);
  const playing = useRef(false);
  const spotlightTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReducedMotion(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);

  const show = useCallback((item: Spotlight) => {
    playing.current = true;
    setSpotlight(item);
    spotlightTimer.current = window.setTimeout(() => {
      const next = queue.current.shift();
      if (next) show(next);
      else { playing.current = false; setSpotlight(null); }
    }, item.kind === 'takeover' ? TAKEOVER_MS : item.kind === 'wearable' ? WEARABLE_MS : CARD_MS);
  }, []);

  const enqueue = useCallback((item: Spotlight) => {
    if (!playing.current) { show(item); return; }
    if (queue.current.length < MAX_QUEUED) queue.current.push(item);
  }, [show]);

  useEffect(() => () => window.clearTimeout(spotlightTimer.current), []);

  const addGift = useCallback((event: LiveGiftItem) => {
    const key = giftKey(event);
    if (seen.current.has(key)) return;
    seen.current.add(key);
    setBanner(event);
    window.setTimeout(() => setBanner(current => current?.clientRequestId === event.clientRequestId ? null : current), 4200);
    // Wearables are worn whatever they cost, and also with reduced motion (without the drop): it is how they are seen.
    if (wearableFor(event.giftId)) {
      enqueue({ event, kind: 'wearable' });
      return;
    }
    // The takeover also plays with reduced motion, as a still frame: it is how a big gift is seen.
    if (event.coinsTotal >= TAKEOVER_MIN_COINS) {
      enqueue({ event, kind: 'takeover' });
      return;
    }
    if (reducedMotion) return;
    if (event.tier === 'high' || event.animation === 'burst') {
      enqueue({ event, kind: 'card' });
      return;
    }
    const amount = event.comboCount > 1 ? Math.min(6, event.comboCount) : event.tier === 'low' ? 4 : 1;
    const next: Visual[] = Array.from({ length: amount }, (_, index) => ({
      id: `${key}-${index}`,
      event,
      kind: event.comboCount > 1 && index === amount - 1 ? 'combo' : event.tier === 'mid' ? 'mid' : 'trail',
      drift: Math.round((Math.random() - 0.5) * 150),
      delay: index * 70,
    }));
    setVisuals(current => [...current, ...next].slice(-40));
    next.forEach(item => window.setTimeout(() => setVisuals(current => current.filter(candidate => candidate.id !== item.id)), 4600 + item.delay));
  }, [enqueue, reducedMotion]);

  const addReaction = useCallback((reaction: LiveReactionItem, delay: number) => {
    const key = reactionKey(reaction);
    if (seen.current.has(key)) return;
    seen.current.add(key);
    if (reducedMotion) return;
    const heart = floatingHeart(key, reactionGlyph(reaction.reaction), delay);
    setHearts(current => [...current, heart].slice(-MAX_HEARTS));
    window.setTimeout(() => setHearts(current => current.filter(item => item.id !== heart.id)), heart.duration + heart.delay + 150);
  }, [reducedMotion]);

  useEffect(() => {
    if (!ready) return;
    if (!primed.current) {
      primed.current = true;
      gifts.forEach((event) => seen.current.add(giftKey(event)));
      reactions.forEach((reaction) => seen.current.add(reactionKey(reaction)));
      return;
    }
    gifts.forEach(addGift);
    const fresh = reactions.filter(reaction => !seen.current.has(reactionKey(reaction)));
    fresh.forEach((reaction, index) => addReaction(reaction, reactionDelay(index, fresh.length)));
  }, [addGift, addReaction, gifts, reactions, ready]);
  useEffect(() => {
    if (seen.current.size <= 1000) return;
    seen.current = new Set(Array.from(seen.current).slice(-400));
  }, [gifts.length, reactions.length]);

  const takeover = spotlight?.kind === 'takeover' ? spotlight.event : null;
  const card = spotlight?.kind === 'card' ? spotlight.event : null;
  const worn = spotlight?.kind === 'wearable' ? spotlight.event : null;
  const wearable = worn ? wearableFor(worn.giftId) : null;
  return <>
  <div className={styles.animationLayer} aria-live="polite">
    {banner ? <div className={styles.giftBanner}><Asset event={banner} className={styles.bannerAsset} /><span><strong>@{banner.sender}</strong> sent {banner.giftName}{banner.quantity > 1 ? ` ×${banner.quantity}` : ''}</span></div> : null}
    <div className={styles.trails}>
      {visuals.map(item => <div className={`${styles.visual} ${styles[item.kind]}`} key={item.id} style={{ '--gift-drift': `${item.drift}px`, '--gift-delay': `${item.delay}ms` } as CSSProperties}><Asset event={item.event} className={styles.visualAsset} />{item.kind === 'combo' ? <b>x{item.event.comboCount}</b> : null}</div>)}
      {hearts.map(heart => <div className={styles.heart} key={heart.id} style={{ '--r-x': `${heart.x}px`, '--r-dir': heart.dir, '--r-sway': heart.sway, '--r-tilt': heart.tilt, '--r-rise': `${heart.rise}px`, '--r-dur': `${heart.duration}ms`, '--gift-delay': `${heart.delay}ms` } as CSSProperties}><span className={styles.heartGlyph}>{heart.glyph}</span></div>)}
    </div>
    {worn && wearable ? <WearableGift key={giftKey(worn)} wearable={wearable} /> : null}
    {card ? <div className={styles.centerBurst}><div className={styles.burstRing} /><Asset event={card} className={styles.burstAsset} /><strong>@{card.sender} · {card.giftName}</strong><span>{card.coinsTotal.toLocaleString()} coins</span></div> : null}
  </div>
  {/* Full viewport and never in the way of taps. The banner above announces the gift to screen readers. */}
  {takeover ? <div className={styles.takeover} key={giftKey(takeover)} aria-hidden="true">
    <div className={styles.takeoverRays} />
    <div className={styles.takeoverConfetti}>{CONFETTI.map((piece, index) => <i key={index} style={{ '--confetti-x': `${piece.x}%`, '--confetti-delay': `${piece.delay}ms`, '--confetti-color': piece.color } as CSSProperties} />)}</div>
    <div className={styles.takeoverCard}>
      <div className={styles.takeoverStage}><div className={styles.takeoverRing} /><Asset event={takeover} className={styles.takeoverAsset} /></div>
      <strong>@{takeover.sender}</strong>
      <span>sent {takeover.giftName}{takeover.quantity > 1 ? ` ×${takeover.quantity}` : ''}</span>
      <b>{takeover.coinsTotal.toLocaleString()} coins</b>
    </div>
  </div> : null}
  </>;
}
