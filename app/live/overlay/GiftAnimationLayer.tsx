'use client';

import { Heart as HeartIcon } from 'lucide-react';
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type CSSProperties, type Ref, type RefObject } from 'react';
import { LIVE_REACTION_SET, reactionArt, type LiveReactionArt } from '../../../lib/live/reactions';
import { wearableFor } from '../../../lib/live/wearables';
import { giftArtSource } from '../../../lib/monetization/giftArt';
import { TAKEOVER_MIN_COINS } from './giftTiers';
import type { LiveGiftItem, LiveReactionItem } from './useLiveFeed';
import WearableGift, { WEARABLE_MS } from './WearableGift';
import fx from './GiftEffects.module.css';
import styles from './LiveOverlay.module.css';

type Visual = { id: string; event: LiveGiftItem; kind: 'trail' | 'mid' | 'combo'; drift: number; delay: number };
/* A floating reaction. Each one gets its own start offset, sway direction and size, tilt, rise height and duration, so
   a run of reactions flows up as a loose stream instead of a single file. */
type Heart = { id: string; art: LiveReactionArt; size: number; x: number; dir: 1 | -1; sway: number; tilt: number; rise: number; duration: number; delay: number; gold: boolean };
/* A gift that has the screen to itself for a moment: the centre card (high tier), the full-screen takeover
   (1,000+ coins) or a wearable worn on the streamer's head (lib/live/wearables.ts). They share one first-in,
   first-out queue so they never overlap. */
type Spotlight = { event: LiveGiftItem; kind: 'card' | 'takeover' | 'wearable'; blast?: BlastBit[] };
/* Tier 1: a combo of a 10-99 coin gift bursts particles from centre right, with an xN badge. */
type BurstBit = { kind: 'icon' | 'spark'; dx: number; dy: number; g: number; rot: number; delay: number };
type Burst = { id: string; event: LiveGiftItem; count: number; bits: BurstBit[] };
/* Tier 2: the full-screen sequence's detonation: glossy icons, metallic shards and light flares. */
type BlastBit = { kind: 'icon' | 'art' | 'shard' | 'flare'; art: string; dx: number; dy: number; g: number; rot: number; delay: number; duration: number; size: number; tone: number };
/* The viewer's own reaction, floated the moment they tap. `settle` says whether the server took it: if it did, its
   copy in a later feed poll is skipped so the tap floats once; if not, no copy is coming. */
export type OwnReaction = { settle: (accepted: boolean) => void };
export type GiftAnimationHandle = { launchOwn: (reaction: string, sending: boolean) => OwnReaction };
/* A sent reaction waiting for its copy from the feed. */
type Echo = { reaction: string; expires: number };

const CARD_MS = 5_200;
/* The full-screen sequence: impact, detonation, then the sender banner (GiftEffects.module.css). */
const TAKEOVER_MS = 4_000;
/* Beyond this many waiting, further spotlights are skipped; their banner still shows. */
const MAX_QUEUED = 10;
/* Tier 1 bounds: gift events worth this many coins (cost x quantity) burst when sent as a combo or in a quantity. */
const BURST_MIN_COINS = 10;
const BURST_MAX_COINS = 99;
const BURST_MS = 1_400;
const MAX_BURSTS = 4;
/* Secondary glossy icons thrown by the full-screen sequence, beside the gift's own art. */
const BLAST_ART = ['/reactions/diamond.svg', '/reactions/heart.svg', '/reactions/crown.svg'];
/* The screen micro-shake on impact: 250ms, at most 4px. */
const SHAKE: Keyframe[] = [{ translate: '0 0' }, { translate: '-4px 2px' }, { translate: '4px -2px' }, { translate: '-3px -2px' }, { translate: '3px 2px' }, { translate: '-2px 1px' }, { translate: '0 0' }];
const SHAKE_AT_MS = 300;

const between = (min: number, max: number) => min + Math.random() * (max - min);

/* 18-24 particles in a ring, alternating the gift's art and gold sparkles. */
function comboBurst(): BurstBit[] {
  const count = 18 + Math.floor(Math.random() * 7);
  return Array.from({ length: count }, (_, index) => {
    const angle = (index / count) * Math.PI * 2 + between(-0.2, 0.2);
    const reach = between(70, 150);
    return { kind: index % 2 ? 'spark' : 'icon', dx: Math.round(Math.cos(angle) * reach), dy: Math.round(Math.sin(angle) * reach), g: Math.round(between(60, 110)), rot: Math.round(between(-200, 200)), delay: Math.round(between(0, 80)) };
  });
}

/* 45-60 pieces thrown from the centre across the whole viewport, starting at 0.5 s and gone by 2.8 s. */
function blastBits(): BlastBit[] {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const count = 45 + Math.floor(Math.random() * 16);
  return Array.from({ length: count }, (_, index) => {
    const slot = index % 5;
    const kind = slot === 0 ? 'flare' : slot === 2 ? 'icon' : slot === 4 ? 'art' : 'shard';
    const angle = between(0, Math.PI * 2);
    const reach = between(0.3, 0.62);
    return {
      kind,
      art: BLAST_ART[index % BLAST_ART.length],
      dx: Math.round(Math.cos(angle) * width * reach),
      dy: Math.round(Math.sin(angle) * height * reach * 0.8 - height * 0.12),
      g: Math.round(height * between(0.25, 0.45)),
      rot: Math.round(between(-540, 540)),
      delay: Math.round(500 + between(0, 350)),
      duration: Math.round(between(1500, 1950)),
      size: Math.round(kind === 'flare' ? between(18, 36) : kind === 'shard' ? between(10, 16) : between(26, 40)),
      tone: index % 3,
    };
  });
}

/* Always an image: bundled art for Unicode gifts, else the gift's own image, else a generic gift box. */
function Asset({ event, className }: { event: LiveGiftItem; className?: string }) {
  return <img className={className} src={giftArtSource(event.giftId, event.assetType, event.assetValue)} alt="" draggable={false} />;
}

/* Reactions arrive in batches, one per feed poll (about every 1.8 s). Their launches are spread across this window so
   the stream keeps flowing between polls. */
const REACTION_SPREAD_MS = 1_600;
const MAX_HEARTS = 36;
/* How long a sent reaction waits for its copy from the feed: while the request is out, then after the server took
   it. The feed carries the last 10 s of reactions, so a copy that has not come by then is not coming. */
const ECHO_SEND_MS = 30_000;
const ECHO_WAIT_MS = 12_000;
const NO_ECHO: OwnReaction = { settle: () => {} };

function reactionDelay(index: number, count: number) {
  const spacing = Math.min(220, REACTION_SPREAD_MS / Math.max(1, count));
  return Math.round(index * spacing + Math.random() * 90);
}

function floatingHeart(id: string, art: LiveReactionArt, delay: number): Heart {
  return {
    id,
    art,
    size: 36 + Math.round(Math.random() * 12),
    x: Math.round(Math.random() * 12 - 6),
    dir: Math.random() < 0.5 ? -1 : 1,
    sway: Math.round((0.8 + Math.random() * 0.4) * 100) / 100,
    tilt: Math.round((0.7 + Math.random() * 0.3) * 100) / 100,
    rise: 280 + Math.round(Math.random() * 80),
    duration: 2400 + Math.round(Math.random() * 800),
    delay,
    gold: Math.random() < 0.35,
  };
}

const giftKey = (event: LiveGiftItem) => `gift:${event.clientRequestId || event.id}`;
const reactionKey = (reaction: LiveReactionItem) => `reaction:${reaction.id}`;

/* `ready` is the feed's `loaded` flag. The first real snapshot is the room's history (up to 30 gifts and 10 seconds of
   reactions sent before this viewer arrived): it is marked seen without animating, so only what happens after the
   viewer joins plays. */
/* `shakeRef` is the stage the impact shakes (the viewer room passes its full-screen stage); without it, the layer's
   parent shakes. `citronHearts` floats likes as flat citron and gold hearts (the viewer room) instead of the 3D art. */
export default function GiftAnimationLayer({ gifts, reactions, ready, ref, shakeRef, citronHearts = false }: { gifts: LiveGiftItem[]; reactions: LiveReactionItem[]; ready: boolean; ref?: Ref<GiftAnimationHandle>; shakeRef?: RefObject<HTMLElement | null>; citronHearts?: boolean }) {
  const [visuals, setVisuals] = useState<Visual[]>([]);
  const [bursts, setBursts] = useState<Burst[]>([]);
  const layerRef = useRef<HTMLDivElement>(null);
  const [hearts, setHearts] = useState<Heart[]>([]);
  const [banner, setBanner] = useState<LiveGiftItem | null>(null);
  const [spotlight, setSpotlight] = useState<Spotlight | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const seen = useRef(new Set<string>());
  const primed = useRef(false);
  const queue = useRef<Spotlight[]>([]);
  const playing = useRef(false);
  const spotlightTimer = useRef<number | undefined>(undefined);
  const echoes = useRef<Echo[]>([]);
  const ownCount = useRef(0);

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
  /* The art is tiny; loading it up front lets the first reaction float without a blank frame. */
  useEffect(() => { LIVE_REACTION_SET.forEach(({ asset }) => { new Image().src = asset; }); }, []);

  const addGift = useCallback((event: LiveGiftItem) => {
    const key = giftKey(event);
    if (seen.current.has(key)) return;
    seen.current.add(key);
    const wearable = Boolean(wearableFor(event.giftId));
    // A full-screen gift is announced by its own sender banner, at the end of its sequence.
    if (wearable || event.coinsTotal < TAKEOVER_MIN_COINS) {
      setBanner(event);
      window.setTimeout(() => setBanner(current => current?.clientRequestId === event.clientRequestId ? null : current), 4200);
    }
    // Wearables are worn whatever they cost, and also with reduced motion (without the drop): it is how they are seen.
    if (wearable) {
      enqueue({ event, kind: 'wearable' });
      return;
    }
    // The full-screen sequence also plays with reduced motion, as still frames: it is how a big gift is seen.
    if (event.coinsTotal >= TAKEOVER_MIN_COINS) {
      enqueue({ event, kind: 'takeover', blast: blastBits() });
      return;
    }
    if (reducedMotion) return;
    if (event.tier === 'high' || event.animation === 'burst') {
      enqueue({ event, kind: 'card' });
      return;
    }
    const count = event.comboCount > 1 ? event.comboCount : event.quantity;
    if (count > 1 && event.coinsTotal >= BURST_MIN_COINS && event.coinsTotal <= BURST_MAX_COINS) {
      const burst: Burst = { id: key, event, count, bits: comboBurst() };
      setBursts(current => [...current, burst].slice(-MAX_BURSTS));
      window.setTimeout(() => setBursts(current => current.filter(item => item.id !== burst.id)), BURST_MS + 250);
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

  const float = useCallback((id: string, reaction: string, delay: number) => {
    const heart = floatingHeart(id, reactionArt(reaction), delay);
    setHearts(current => [...current, heart].slice(-MAX_HEARTS));
    window.setTimeout(() => setHearts(current => current.filter(item => item.id !== heart.id)), heart.duration + heart.delay + 150);
  }, []);

  /* Takes the oldest of this viewer's sent reactions still waiting for a copy with this key. The feed carries no
     sender, so a copy can be matched to someone else's identical reaction; either way each key floats as many times
     as it was sent. */
  const claimEcho = useCallback((reaction: string) => {
    const now = performance.now();
    const waiting = echoes.current.filter(echo => echo.expires > now);
    const index = waiting.findIndex(echo => echo.reaction === reaction);
    if (index >= 0) waiting.splice(index, 1);
    echoes.current = waiting;
    return index >= 0;
  }, []);

  const addReaction = useCallback((reaction: LiveReactionItem, delay: number) => {
    const key = reactionKey(reaction);
    if (seen.current.has(key)) return;
    seen.current.add(key);
    if (claimEcho(reaction.reaction)) return;
    if (reducedMotion) return;
    float(key, reaction.reaction, delay);
  }, [claimEcho, float, reducedMotion]);

  useImperativeHandle(ref, () => ({
    launchOwn: (reaction: string, sending: boolean) => {
      ownCount.current += 1;
      if (!reducedMotion) float(`own:${ownCount.current}`, reaction, 0);
      if (!sending) return NO_ECHO;
      const echo: Echo = { reaction, expires: performance.now() + ECHO_SEND_MS };
      echoes.current.push(echo);
      return {
        settle: (accepted: boolean) => {
          if (accepted) echo.expires = Math.min(echo.expires, performance.now() + ECHO_WAIT_MS);
          else echoes.current = echoes.current.filter(item => item !== echo);
        },
      };
    },
  }), [float, reducedMotion]);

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
  /* The impact shakes the stage once, as the hero lands. */
  useEffect(() => {
    if (spotlight?.kind !== 'takeover' || reducedMotion) return;
    const target = shakeRef?.current ?? layerRef.current?.parentElement;
    if (!target || typeof target.animate !== 'function') return;
    const timer = window.setTimeout(() => target.animate(SHAKE, { duration: 250, easing: 'linear' }), SHAKE_AT_MS);
    return () => window.clearTimeout(timer);
  }, [reducedMotion, shakeRef, spotlight]);

  useEffect(() => {
    if (seen.current.size <= 1000) return;
    seen.current = new Set(Array.from(seen.current).slice(-400));
  }, [gifts.length, reactions.length]);

  const takeover = spotlight?.kind === 'takeover' ? spotlight : null;
  const card = spotlight?.kind === 'card' ? spotlight.event : null;
  const worn = spotlight?.kind === 'wearable' ? spotlight.event : null;
  const wearable = worn ? wearableFor(worn.giftId) : null;
  return <>
  <div className={styles.animationLayer} ref={layerRef} aria-live="polite">
    {banner ? <div className={styles.giftBanner}><Asset event={banner} className={styles.bannerAsset} /><span><strong>@{banner.sender}</strong> sent {banner.giftName}{banner.quantity > 1 ? ` ×${banner.quantity}` : ''}</span></div> : null}
    <div className={styles.trails}>
      {visuals.map(item => <div className={`${styles.visual} ${styles[item.kind]}`} key={item.id} style={{ '--gift-drift': `${item.drift}px`, '--gift-delay': `${item.delay}ms` } as CSSProperties}><Asset event={item.event} className={styles.visualAsset} />{item.kind === 'combo' ? <b>x{item.event.comboCount}</b> : null}</div>)}
      {hearts.map(heart => <div className={styles.heart} key={heart.id} style={{ '--r-size': `${heart.size}px`, '--r-x': `${heart.x}px`, '--r-dir': heart.dir, '--r-sway': heart.sway, '--r-tilt': heart.tilt, '--r-rise': `${heart.rise}px`, '--r-dur': `${heart.duration}ms`, '--gift-delay': `${heart.delay}ms` } as CSSProperties}><span className={styles.heartGlyph}>{citronHearts && heart.art.key === 'heart' ? <HeartIcon className={`${styles.citronHeart} ${heart.gold ? styles.goldHeart : ''}`} aria-hidden="true" /> : <img src={heart.art.asset} alt="" draggable={false} />}</span></div>)}
    </div>
    {bursts.map(burst => <div className={fx.burst} key={burst.id} aria-hidden="true">
      {burst.bits.map((bit, index) => <span key={index} className={`${fx.bit} ${bit.kind === 'spark' ? fx.spark : ''}`} style={{ '--dx': `${bit.dx}px`, '--dy': `${bit.dy}px`, '--g': `${bit.g}px`, '--rot': `${bit.rot}deg`, '--bit-delay': `${bit.delay}ms` } as CSSProperties}>{bit.kind === 'icon' ? <Asset event={burst.event} /> : null}</span>)}
      <b className={fx.comboBadge}>x{burst.count}</b>
    </div>)}
    {/* The full-screen gift's sender banner: in the DOM (and read out) from the start, shown from 2.8 s. */}
    {takeover ? <div className={fx.senderBanner} key={giftKey(takeover.event)}>
      <span className={fx.senderText}><strong>@{takeover.event.sender}</strong><span>sent {takeover.event.giftName}{takeover.event.quantity > 1 ? ` ×${takeover.event.quantity}` : ''}</span></span>
      <Asset event={takeover.event} className={fx.senderIcon} />
    </div> : null}
    {worn && wearable ? <WearableGift key={giftKey(worn)} wearable={wearable} /> : null}
    {card ? <div className={styles.centerBurst}><div className={styles.burstRing} /><Asset event={card} className={styles.burstAsset} /><strong>@{card.sender} · {card.giftName}</strong><span>{card.coinsTotal.toLocaleString()} coins</span></div> : null}
  </div>
  {/* Full viewport and never in the way of taps; the sender banner above announces the gift to screen readers. */}
  {takeover ? <div className={fx.blast} key={giftKey(takeover.event)} aria-hidden="true">
    <div className={fx.dim} />
    <div className={fx.shockwave} />
    <div className={`${fx.shockwave} ${fx.shockwaveLate}`} />
    <div className={fx.debris}>{takeover.blast?.map((bit, index) => <span key={index} className={`${fx.debrisBit} ${bit.kind === 'shard' ? fx.shard : bit.kind === 'flare' ? fx.flare : ''}`} data-tone={bit.tone} style={{ '--dx': `${bit.dx}px`, '--dy': `${bit.dy}px`, '--g': `${bit.g}px`, '--rot': `${bit.rot}deg`, '--bit-delay': `${bit.delay}ms`, '--bit-dur': `${bit.duration}ms`, '--size': `${bit.size}px` } as CSSProperties}>
      {bit.kind === 'icon' ? <Asset event={takeover.event} /> : bit.kind === 'art' ? <img src={bit.art} alt="" draggable={false} /> : bit.kind === 'flare' ? <i /> : null}
    </span>)}</div>
    <div className={fx.hero}><Asset event={takeover.event} className={fx.heroAsset} /></div>
  </div> : null}
  {/* While a big gift plays: the pulsing gold and magenta border. */}
  {spotlight ? <div className={fx.giftBorder} aria-hidden="true" /> : null}
  </>;
}
