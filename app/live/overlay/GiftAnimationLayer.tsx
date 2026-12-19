'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { TAKEOVER_MIN_COINS } from './giftTiers';
import type { LiveGiftItem, LiveReactionItem } from './useLiveFeed';
import styles from './LiveOverlay.module.css';

type Visual = { id: string; event: LiveGiftItem; kind: 'trail' | 'mid' | 'combo'; drift: number; delay: number };
type Heart = { id: string; glyph: string; drift: number; delay: number };
/* A gift that has the screen to itself for a moment: the centre card (high tier) or the full-screen takeover
   (1,000+ coins). They share one first-in, first-out queue so they never overlap. */
type Spotlight = { event: LiveGiftItem; kind: 'card' | 'takeover' };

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
    }, item.kind === 'takeover' ? TAKEOVER_MS : CARD_MS);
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

  const addReaction = useCallback((reaction: LiveReactionItem) => {
    const key = reactionKey(reaction);
    if (seen.current.has(key)) return;
    seen.current.add(key);
    if (reducedMotion) return;
    const heart = { id: key, glyph: reactionGlyph(reaction.reaction), drift: Math.round((Math.random() - 0.5) * 140), delay: Math.round(Math.random() * 180) };
    setHearts(current => [...current, heart].slice(-24));
    window.setTimeout(() => setHearts(current => current.filter(item => item.id !== heart.id)), 4000 + heart.delay);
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
    reactions.forEach(addReaction);
  }, [addGift, addReaction, gifts, reactions, ready]);
  useEffect(() => {
    if (seen.current.size <= 1000) return;
    seen.current = new Set(Array.from(seen.current).slice(-400));
  }, [gifts.length, reactions.length]);

  const takeover = spotlight?.kind === 'takeover' ? spotlight.event : null;
  const card = spotlight?.kind === 'card' ? spotlight.event : null;
  return <>
  <div className={styles.animationLayer} aria-live="polite">
    {banner ? <div className={styles.giftBanner}><Asset event={banner} className={styles.bannerAsset} /><span><strong>@{banner.sender}</strong> sent {banner.giftName}{banner.quantity > 1 ? ` ×${banner.quantity}` : ''}</span></div> : null}
    <div className={styles.trails}>
      {visuals.map(item => <div className={`${styles.visual} ${styles[item.kind]}`} key={item.id} style={{ '--gift-drift': `${item.drift}px`, '--gift-delay': `${item.delay}ms` } as CSSProperties}><Asset event={item.event} className={styles.visualAsset} />{item.kind === 'combo' ? <b>x{item.event.comboCount}</b> : null}</div>)}
      {hearts.map(heart => <div className={styles.heart} key={heart.id} style={{ '--gift-drift': `${heart.drift}px`, '--gift-delay': `${heart.delay}ms` } as CSSProperties}>{heart.glyph}</div>)}
    </div>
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
