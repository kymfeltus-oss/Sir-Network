'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { LiveGiftItem, LiveReactionItem } from './useLiveFeed';
import styles from './LiveOverlay.module.css';

type Visual = { id: string; event: LiveGiftItem; kind: 'trail' | 'mid' | 'combo'; drift: number; delay: number };
type Heart = { id: string; glyph: string; drift: number; delay: number };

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
  const [high, setHigh] = useState<LiveGiftItem | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const seen = useRef(new Set<string>());
  const primed = useRef(false);
  const highQueue = useRef<LiveGiftItem[]>([]);
  const highPlaying = useRef(false);

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReducedMotion(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);

  const finishHigh = useCallback(() => {
    const next = highQueue.current.shift() || null;
    if (next) {
      setHigh(next);
      window.setTimeout(finishHigh, 5200);
    } else {
      highPlaying.current = false;
      setHigh(null);
    }
  }, []);

  const playHigh = useCallback((event: LiveGiftItem) => {
    if (highPlaying.current) {
      highQueue.current.push(event);
      return;
    }
    highPlaying.current = true;
    setHigh(event);
    window.setTimeout(finishHigh, 5200);
  }, [finishHigh]);

  const addGift = useCallback((event: LiveGiftItem) => {
    const key = giftKey(event);
    if (seen.current.has(key)) return;
    seen.current.add(key);
    setBanner(event);
    window.setTimeout(() => setBanner(current => current?.clientRequestId === event.clientRequestId ? null : current), 4200);
    if (reducedMotion) return;
    if (event.tier === 'high' || event.animation === 'burst') {
      playHigh(event);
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
  }, [playHigh, reducedMotion]);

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

  return <div className={styles.animationLayer} aria-live="polite">
    {banner ? <div className={styles.giftBanner}><Asset event={banner} className={styles.bannerAsset} /><span><strong>@{banner.sender}</strong> sent {banner.giftName}{banner.quantity > 1 ? ` ×${banner.quantity}` : ''}</span></div> : null}
    <div className={styles.trails}>
      {visuals.map(item => <div className={`${styles.visual} ${styles[item.kind]}`} key={item.id} style={{ '--gift-drift': `${item.drift}px`, '--gift-delay': `${item.delay}ms` } as CSSProperties}><Asset event={item.event} className={styles.visualAsset} />{item.kind === 'combo' ? <b>x{item.event.comboCount}</b> : null}</div>)}
      {hearts.map(heart => <div className={styles.heart} key={heart.id} style={{ '--gift-drift': `${heart.drift}px`, '--gift-delay': `${heart.delay}ms` } as CSSProperties}>{heart.glyph}</div>)}
    </div>
    {high ? <div className={styles.centerBurst}><div className={styles.burstRing} /><Asset event={high} className={styles.burstAsset} /><strong>@{high.sender} · {high.giftName}</strong><span>{high.coinsTotal.toLocaleString()} coins</span></div> : null}
  </div>;
}
