'use client';

import { useCallback, useEffect, useState } from 'react';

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
};

export type LiveFeed = {
  isLive: boolean;
  broadcastId: number | null;
  viewerCount: number | null;
  messages: LiveChatItem[];
  gifts: LiveGiftItem[];
  fetchedAt: number;
};

export type LiveFeedState = {
  feed: LiveFeed;
  loading: boolean;
  error: string;
  refresh: () => Promise<void>;
};

const EMPTY_FEED: LiveFeed = { isLive: false, broadcastId: null, viewerCount: null, messages: [], gifts: [], fetchedAt: 0 };

export function useLiveFeed(live: boolean): LiveFeedState {
  const [feed, setFeed] = useState<LiveFeed>(EMPTY_FEED);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    if (!live) {
      setFeed(EMPTY_FEED);
      setError('');
      return;
    }
    setLoading(true);
    try {
      const response = await fetch('/api/live/feed', { cache: 'no-store' });
      if (!response.ok) throw new Error('Live feed unavailable.');
      const body = await response.json() as Partial<LiveFeed>;
      setFeed({
        isLive: Boolean(body.isLive),
        broadcastId: body.broadcastId == null ? null : Number(body.broadcastId),
        viewerCount: body.viewerCount == null ? null : Number(body.viewerCount),
        messages: Array.isArray(body.messages) ? body.messages : [],
        gifts: Array.isArray(body.gifts) ? body.gifts : [],
        fetchedAt: Number(body.fetchedAt || Date.now()),
      });
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Live feed unavailable.');
    } finally {
      setLoading(false);
    }
  }, [live]);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const schedule = () => {
      if (!cancelled) timer = window.setTimeout(run, document.visibilityState === 'hidden' ? 6000 : 1500);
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

  return { feed, loading, error, refresh };
}

