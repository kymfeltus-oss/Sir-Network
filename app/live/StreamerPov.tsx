'use client';

import { Gift, MessageCircle, Send, Settings, Share2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import DirectCameraViewer from './players/DirectCameraViewer';
import HlsViewer from './players/HlsViewer';
import { useLiveFeed, type LiveGiftItem } from './overlay/useLiveFeed';
import styles from './StreamerPov.module.css';

type StreamerPovProps = {
  live: boolean;
  playbackUrl: string | null;
  cameraChannel: string | null;
  viewerCount: number | null;
  onExit: () => void;
};

type ReactionBurst = { id: string; glyph: string };

function requestId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function safeAsset(value: string) {
  return value.startsWith('/') || value.startsWith('https://') ? value : '';
}

function GiftAsset({ gift, className }: { gift: Pick<LiveGiftItem, 'assetType' | 'assetValue' | 'fallbackEmoji'>; className?: string }) {
  if (gift.assetType === 'unicode') return <span className={className} aria-hidden="true">{gift.assetValue || gift.fallbackEmoji}</span>;
  const source = safeAsset(gift.assetValue);
  return source ? <img className={className} src={source} alt="" /> : <span className={className} aria-hidden="true">{gift.fallbackEmoji}</span>;
}

function reactionGlyph(reaction: string) {
  return ({ like: '👍', heart: '❤', fire: '🔥', clap: '👏', wow: '🤯' } as Record<string, string>)[reaction.toLowerCase()] || '❤';
}

export default function StreamerPov({ live, playbackUrl, cameraChannel, viewerCount, onExit }: StreamerPovProps) {
  const { feed, loaded, refresh } = useLiveFeed(live);
  const [giftQueue, setGiftQueue] = useState<LiveGiftItem[]>([]);
  const [activeGift, setActiveGift] = useState<LiveGiftItem | null>(null);
  const [activeEffect, setActiveEffect] = useState<LiveGiftItem | null>(null);
  const [reactionBursts, setReactionBursts] = useState<ReactionBurst[]>([]);
  const [composer, setComposer] = useState('');
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState('');
  const [optionsOpen, setOptionsOpen] = useState(false);
  const composerRef = useRef<HTMLInputElement>(null);
  const seenGifts = useRef(new Set<string>());
  const hydratedGifts = useRef(false);
  const seenReactions = useRef(new Set<string>());
  const hydratedReactions = useRef(false);

  const enqueueGift = useCallback((gift: LiveGiftItem) => {
    setGiftQueue((current) => [...current, gift].slice(-12));
  }, []);

  // Prime from the first real snapshot (`loaded`), not the hook's empty initial state: gifts and reactions already in
  // it happened before this screen opened and must not replay. Re-primes after the feed goes offline.
  useEffect(() => {
    if (!loaded) { hydratedGifts.current = false; return; }
    if (!hydratedGifts.current) {
      feed.gifts.forEach((gift) => seenGifts.current.add(`${gift.broadcastId}:${gift.id}`));
      hydratedGifts.current = true;
      return;
    }
    const fresh = feed.gifts.filter((gift) => {
      const key = `${gift.broadcastId}:${gift.id}`;
      if (seenGifts.current.has(key)) return false;
      seenGifts.current.add(key);
      return true;
    });
    fresh.forEach(enqueueGift);
  }, [enqueueGift, feed.gifts, loaded]);

  useEffect(() => {
    if (!loaded) { hydratedReactions.current = false; return; }
    if (!hydratedReactions.current) {
      feed.reactions.forEach((reaction) => seenReactions.current.add(reaction.id));
      hydratedReactions.current = true;
      return;
    }
    const fresh = feed.reactions.filter((reaction) => {
      if (seenReactions.current.has(reaction.id)) return false;
      seenReactions.current.add(reaction.id);
      return true;
    });
    if (!fresh.length) return;
    const bursts = fresh.map((reaction) => ({ id: `${reaction.id}-${Date.now()}`, glyph: reactionGlyph(reaction.reaction) }));
    setReactionBursts((current) => [...current, ...bursts].slice(-12));
    bursts.forEach((burst) => window.setTimeout(() => setReactionBursts((current) => current.filter((item) => item.id !== burst.id)), 3400));
  }, [feed.reactions, loaded]);

  useEffect(() => {
    if (activeGift || giftQueue.length === 0) return;
    const [next, ...rest] = giftQueue;
    setGiftQueue(rest);
    setActiveGift(next);
    if (next.tier.toLowerCase() === 'high' || next.animation.toLowerCase() === 'burst') setActiveEffect(next);
  }, [activeGift, giftQueue]);

  useEffect(() => {
    if (!activeGift) return;
    const timer = window.setTimeout(() => setActiveGift(null), 4200);
    return () => window.clearTimeout(timer);
  }, [activeGift]);

  useEffect(() => {
    if (!activeEffect) return;
    const timer = window.setTimeout(() => setActiveEffect(null), 4500);
    return () => window.clearTimeout(timer);
  }, [activeEffect]);

  const sendChat = useCallback(async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = composer.trim();
    if (!body || busy || !live) return;
    setBusy('chat');
    setStatus('');
    try {
      const response = await fetch('/api/live/chat', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body }) });
      if (!response.ok) throw new Error(`Chat message was not sent (${response.status}).`);
      setComposer('');
      await refresh();
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : 'Chat message was not sent.');
    } finally {
      setBusy('');
    }
  }, [busy, composer, live, refresh]);

  const shareStream = useCallback(async () => {
    const url = window.location.href;
    try {
      if (navigator.share) await navigator.share({ title: 'Live stream', url });
      else { await navigator.clipboard.writeText(url); setStatus('Live link copied.'); }
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      setStatus('Live link could not be shared.');
    }
  }, []);

  const count = live ? Math.max(0, viewerCount ?? feed.viewerCount ?? 0) : 0;
  const receivedGifts = feed.totals.gifts || feed.gifts.length;
  const receivedCoins = feed.totals.coins || feed.gifts.reduce((total, gift) => total + gift.coinsTotal, 0);
  const streamConnection = !live ? 'OFFLINE' : cameraChannel ? 'CAMERA FEED CONNECTED' : playbackUrl ? 'READY · LIVE PLAYBACK' : 'WAITING FOR PLAYBACK';
  const streamSource = cameraChannel ? 'Browser camera' : playbackUrl ? 'HLS playback' : 'Offline';
  const video = live && cameraChannel
    ? <DirectCameraViewer channel={cameraChannel} framed={false} immersive />
    : live && playbackUrl
      ? <HlsViewer url={playbackUrl} framed={false} immersive />
      : null;

  return <main className={styles.pov} aria-label="Streamer point of view">
    <div className={styles.videoLayer}>{video || <div className={styles.offline}><strong>LIVE STREAM OFFLINE</strong><span>The stream will appear here when the signal starts.</span></div>}</div>
    <div className={styles.videoShade} aria-hidden="true" />

    <header className={styles.topBar}>
      <div className={styles.statusGroup}>
        <span className={`${styles.liveBadge} ${live ? '' : styles.offlineBadge}`}><i />{live ? 'LIVE' : 'OFFLINE'}</span>
        <span className={styles.viewerPill}><span className={styles.viewerDot} />{count.toLocaleString()} {count === 1 ? 'viewer' : 'viewers'}</span>
        <div className={styles.supportSummary} role="status"><Gift size={15} aria-hidden="true" /><span><b>CREATOR VIEW</b><strong>{receivedGifts.toLocaleString()} gifts · {receivedCoins.toLocaleString()} coins</strong></span></div>
        {activeGift ? <div className={styles.giftPill} role="status" aria-live="polite">{safeAsset(activeGift.senderAvatar || '') ? <img className={`${styles.avatar} ${styles.avatarImage}`} src={safeAsset(activeGift.senderAvatar || '')} alt="" /> : <span className={styles.avatar} aria-hidden="true">{activeGift.sender.slice(0, 1).toUpperCase()}</span>}<span><b>@{activeGift.sender}</b> sent a <em>{activeGift.giftName}</em></span><GiftAsset gift={activeGift} className={styles.giftIcon} /></div> : <span className={styles.supportHint}>{live ? 'Incoming gifts and reactions appear here.' : 'Creator engagement controls appear when the broadcast is live.'}</span>}
      </div>
      <div className={styles.topActions}><div className={styles.optionsWrap}><button className={styles.optionsButton} type="button" onClick={() => setOptionsOpen((current) => !current)} aria-expanded={optionsOpen} aria-controls="streamer-stream-options"><Settings size={17} aria-hidden="true" /><span>Stream status</span></button>{optionsOpen ? <div className={styles.optionsMenu} id="streamer-stream-options" role="status"><strong>Stream options</strong><dl><div><dt>Connection</dt><dd>{streamConnection}</dd></div><div><dt>Source</dt><dd>{streamSource}</dd></div><div><dt>Viewer count</dt><dd>{count.toLocaleString()}</dd></div></dl></div> : null}</div><button className={styles.exitButton} type="button" onClick={onExit} aria-label="Exit Streamer POV and browse catalog"><X size={20} aria-hidden="true" /><span>Browse catalog</span></button></div>
    </header>

    {activeEffect ? <div className={styles.centerEffect} role="status" aria-live="polite"><div className={styles.effectHalo} /><GiftAsset gift={activeEffect} className={styles.effectGift} /><strong>{activeEffect.giftName}</strong><span>@{activeEffect.sender} sent a premium gift</span></div> : null}
    <div className={styles.reactionBursts} aria-hidden="true">{reactionBursts.map((burst) => <span className={styles.reactionBurst} key={burst.id}>{burst.glyph}</span>)}</div>

    <section className={styles.chatOverlay} aria-label="Live chat">
      <div className={styles.chatList} aria-live="polite">
        {feed.chat.slice(-8).map((message) => <div className={styles.chatMessage} key={message.id}><strong>@{message.author}</strong><span>{message.body}</span></div>)}
      </div>
      <form className={styles.composer} onSubmit={sendChat}>
        <input ref={composerRef} value={composer} onChange={(event) => setComposer(event.target.value)} maxLength={500} placeholder={live ? 'Reply to your audience…' : 'Chat is available when live…'} aria-label="Live chat message" />
        <button type="submit" disabled={!composer.trim() || Boolean(busy) || !live} aria-label="Send chat message"><Send size={17} aria-hidden="true" /></button>
      </form>
    </section>

    <nav className={styles.actionRail} aria-label="Streamer actions">
      <button type="button" onClick={() => composerRef.current?.focus()} aria-label="Focus live chat"><MessageCircle size={24} aria-hidden="true" /><span>Chat</span></button>
      <button type="button" onClick={() => void shareStream()} aria-label="Share live stream"><Share2 size={24} aria-hidden="true" /><span>Share</span></button>
    </nav>

    {status ? <div className={styles.status} role="status">{status}</div> : null}
  </main>;
}
