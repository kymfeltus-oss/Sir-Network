'use client';

import { useCallback, useEffect, useState } from 'react';
import { EMPTY_LIVE_GAME, normalizeLiveGame, type LiveGame } from '../../../lib/live/goal';

export type LiveChatItem = {
  id: number;
  author: string;
  body: string;
  createdAt: string;
  pinned?: boolean;
};

export type LiveGiftItem = {
  id: number;
  broadcastId: number;
  senderId: number;
  sender: string;
  senderAvatar?: string;
  recipientId: number | null;
  giftId: string;
  giftName: string;
  coinCost: number;
  assetType: string;
  assetValue: string;
  fallbackEmoji: string;
  tier: string;
  animation: string;
  quantity: number;
  coinsTotal: number;
  creatorCoins: number;
  comboId: string;
  comboCount: number;
  clientRequestId: string;
  created: number;
  createdAt: string;
};

export type LiveReactionItem = { id: string; reaction: string; at: number };
export type Supporter = { sender: string; coins: number; gifts: number };

export type LiveFeed = {
  live: boolean;
  sessionStatus: string;
  sessionId: string | null;
  broadcastId: number | null;
  title: string;
  chat: LiveChatItem[];
  /** The host's pinned message, if any; it can be older than every message in `chat`. */
  pinned: LiveChatItem | null;
  gifts: LiveGiftItem[];
  reactions: LiveReactionItem[];
  supporters: Supporter[];
  totals: { coins: number; gifts: number; supporters: number };
  viewerCount: number;
  game: LiveGame;
  serverTime: number;
};

/* `loaded` turns true with the first snapshot read from the server (and back to false while disabled). Until then
   `feed` is EMPTY_FEED, so consumers must not treat it as the room's history: gifts and reactions already in the
   first real snapshot happened before this viewer arrived and are marked seen, never replayed. */
export type LiveFeedState = { feed: LiveFeed; loaded: boolean; loading: boolean; error: string; locked: { minTierRank: number } | null; refresh: () => Promise<void> };

const EMPTY_FEED: LiveFeed = {
  live: false,
  sessionStatus: 'offline',
  sessionId: null,
  broadcastId: null,
  title: '',
  chat: [],
  pinned: null,
  gifts: [],
  reactions: [],
  supporters: [],
  totals: { coins: 0, gifts: 0, supporters: 0 },
  viewerCount: 0,
  game: EMPTY_LIVE_GAME,
  serverTime: 0,
};

function numberValue(value: unknown, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function textValue(value: unknown, fallback = '') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

/* Shared with the host screen's feed (app/owner/publish/camera/useHostFeed.ts), so both read the same shapes. */
export function normalizeChat(value: unknown): LiveChatItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const row = entry as Record<string, unknown>;
    const body = textValue(row.body ?? row.text);
    if (!body) return [];
    return [{
      id: numberValue(row.id, Date.now()),
      author: textValue(row.author ?? row.handle ?? row.name, 'Member'),
      body,
      createdAt: textValue(row.createdAt ?? row.created, new Date().toISOString()),
      pinned: Boolean(row.pinned),
    }];
  });
}

export function normalizeGifts(value: unknown): LiveGiftItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const row = entry as Record<string, unknown>;
    const giftName = textValue(row.giftName ?? row.name);
    if (!giftName) return [];
    const created = numberValue(row.created, Date.parse(textValue(row.createdAt)) || Date.now());
    return [{
      id: numberValue(row.id, created),
      broadcastId: numberValue(row.broadcastId),
      senderId: numberValue(row.senderId ?? row.senderUserId),
      sender: textValue(row.sender, 'Viewer'),
      senderAvatar: textValue(row.senderAvatar ?? row.avatarUrl ?? row.avatar),
      recipientId: row.recipientId == null ? null : numberValue(row.recipientId),
      giftId: textValue(row.giftId),
      giftName,
      coinCost: numberValue(row.coinCost),
      assetType: textValue(row.assetType, 'unicode'),
      assetValue: textValue(row.assetValue, textValue(row.fallbackEmoji, '🎁')),
      fallbackEmoji: textValue(row.fallbackEmoji, '🎁'),
      tier: textValue(row.tier, 'low'),
      animation: textValue(row.animation, 'trail'),
      quantity: Math.max(1, numberValue(row.quantity, 1)),
      coinsTotal: numberValue(row.coinsTotal),
      creatorCoins: numberValue(row.creatorCoins),
      comboId: textValue(row.comboId),
      comboCount: Math.max(1, numberValue(row.comboCount, 1)),
      clientRequestId: textValue(row.clientRequestId, `${created}-${giftName}`),
      created,
      createdAt: textValue(row.createdAt, new Date(created).toISOString()),
    }];
  });
}

export function normalizeReactions(value: unknown): LiveReactionItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const row = entry as Record<string, unknown>;
    const reaction = textValue(row.reaction);
    if (!reaction) return [];
    return [{ id: textValue(row.id, `${row.at ?? Date.now()}-${reaction}`), reaction, at: numberValue(row.at, Date.now()) }];
  });
}

export function normalizeSupporters(value: unknown): Supporter[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const row = entry as Record<string, unknown>;
    return [{ sender: textValue(row.sender, 'Supporter'), coins: numberValue(row.coins), gifts: numberValue(row.gifts) }];
  });
}

export function normalizePinned(value: unknown): LiveChatItem | null {
  const [pinned] = normalizeChat(value && typeof value === 'object' && !Array.isArray(value) ? [value] : []);
  return pinned ? { ...pinned, pinned: true } : null;
}

function normalizeFeed(body: Record<string, unknown>): LiveFeed {
  const chat = normalizeChat(body.chat ?? body.messages);
  const gifts = normalizeGifts(body.gifts ?? body.giftEvents ?? body.recentGifts);
  const totals = body.totals && typeof body.totals === 'object' && !Array.isArray(body.totals) ? body.totals as Record<string, unknown> : {};
  const supporters = normalizeSupporters(body.supporters);
  return {
    live: Boolean(body.live ?? body.isLive),
    sessionStatus: textValue(body.sessionStatus, Boolean(body.live ?? body.isLive) ? 'live' : 'offline'),
    sessionId: typeof body.sessionId === 'string' ? body.sessionId : null,
    broadcastId: body.broadcastId == null ? null : numberValue(body.broadcastId),
    title: textValue(body.title),
    chat,
    pinned: normalizePinned(body.pinned),
    gifts,
    reactions: normalizeReactions(body.reactions),
    supporters,
    totals: { coins: numberValue(totals.coins), gifts: numberValue(totals.gifts), supporters: numberValue(totals.supporters) },
    viewerCount: Math.max(0, numberValue(body.viewerCount)),
    game: normalizeLiveGame(body.game),
    serverTime: numberValue(body.serverTime ?? body.fetchedAt, Date.now()),
  };
}

export function useLiveFeed(enabled = true): LiveFeedState {
  const [feed, setFeed] = useState<LiveFeed>(EMPTY_FEED);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [locked, setLocked] = useState<{ minTierRank: number } | null>(null);

  const refresh = useCallback(async () => {
    if (!enabled) {
      setFeed(EMPTY_FEED);
      setLoaded(false);
      setError('');
      setLocked(null);
      return;
    }
    setLoading(true);
    try {
      const response = await fetch('/api/live/feed', { cache: 'no-store', credentials: 'include' });
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: string; detail?: string };
        throw new Error(body.error || body.detail || `Live feed unavailable (HTTP ${response.status}).`);
      }
      const body = await response.json() as Record<string, unknown>;
      if (body.locked === true && body.code === 'SOCIETY_REQUIRED') {
        setLocked({ minTierRank: Number.isInteger(Number(body.minTierRank)) ? Number(body.minTierRank) : 1 });
        setFeed(EMPTY_FEED);
        setLoaded(false);
        setError('');
        return;
      }
      setLocked(null);
      setFeed(normalizeFeed(body));
      setLoaded(true);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Live feed unavailable.');
    } finally {
      setLoading(false);
    }
  }, [enabled]);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const schedule = () => {
      if (!cancelled) timer = window.setTimeout(run, document.visibilityState === 'hidden' ? 6000 : 1800);
    };
    const run = async () => {
      await refresh();
      schedule();
    };
    const onVisibility = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      void run();
    };
    document.addEventListener('visibilitychange', onVisibility);
    void run();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refresh]);

  return { feed, loaded, loading, error, locked, refresh };
}
