'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { LIKE_FLUSH_MS, MAX_LIKES_PER_BATCH } from '../../../lib/live/goal';
import type { GiftAnimationHandle, OwnReaction } from './GiftAnimationLayer';

const COMBO_MS = 2_500;

type LikesOptions = {
  live: boolean;
  sessionId: string | null;
  /** The server's count, from the feed. */
  likeCount: number;
  animations: RefObject<GiftAnimationHandle | null>;
  onError: (message: string) => void;
  /** The server refused the likes (403): the viewer's level may no longer open this live. */
  onRefused: () => void;
};

/* Likes: each tap floats a heart, adds to the combo and shows in the count at once, and taps go to the server together
   every few seconds (POST /api/live/reactions with `count`). */
export function useLikes({ live, sessionId, likeCount, animations, onError, onRefused }: LikesOptions) {
  // Taps the server has not answered for yet, and its latest answer, which can be newer than the feed.
  const [unsent, setUnsent] = useState(0);
  const [confirmed, setConfirmed] = useState<{ sessionId: string | null; count: number }>({ sessionId: null, count: 0 });
  const [combo, setCombo] = useState(0);
  const pending = useRef(0);
  const echo = useRef<OwnReaction | null>(null);
  const flushTimer = useRef<number | undefined>(undefined);
  const comboTimer = useRef<number | undefined>(undefined);
  const session = useRef(sessionId);
  const report = useRef(onError);
  const refused = useRef(onRefused);
  useEffect(() => { session.current = sessionId; report.current = onError; refused.current = onRefused; }, [onError, onRefused, sessionId]);

  const flush = useCallback(async (leaving = false) => {
    window.clearTimeout(flushTimer.current);
    flushTimer.current = undefined;
    const count = Math.min(pending.current, MAX_LIKES_PER_BATCH);
    if (!count) return;
    pending.current -= count;
    if (pending.current) flushTimer.current = window.setTimeout(() => void flush(), LIKE_FLUSH_MS);
    const own = echo.current;
    echo.current = null;
    const sentFor = session.current;
    try {
      const clientRequestId = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const response = await fetch('/api/live/reactions', { method: 'POST', credentials: 'include', keepalive: leaving, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reaction: 'heart', count, clientRequestId }) });
      const body = await response.json().catch(() => ({})) as { accepted?: boolean; likeCount?: number; error?: string };
      if (response.status === 403) refused.current();
      if (!response.ok) throw new Error(body.error || 'Your likes were not sent.');
      own?.settle(body.accepted !== false);
      if (typeof body.likeCount === 'number') setConfirmed({ sessionId: sentFor, count: body.likeCount });
    } catch (cause) {
      own?.settle(false);
      report.current(cause instanceof Error ? cause.message : 'Your likes were not sent.');
    } finally {
      setUnsent(current => Math.max(0, current - count));
    }
  }, []);

  // Taps still waiting go out when the viewer leaves.
  useEffect(() => {
    const leave = () => { void flush(true); };
    window.addEventListener('pagehide', leave);
    return () => { window.removeEventListener('pagehide', leave); window.clearTimeout(comboTimer.current); leave(); };
  }, [flush]);

  const like = useCallback(() => {
    if (!live) return;
    // One heart per batch reaches the feed, so only the first tap of a batch waits for its copy there.
    const first = echo.current === null;
    const own = animations.current?.launchOwn('heart', first);
    if (first && own) echo.current = own;
    pending.current += 1;
    setUnsent(current => current + 1);
    setCombo(current => current + 1);
    window.clearTimeout(comboTimer.current);
    comboTimer.current = window.setTimeout(() => setCombo(0), COMBO_MS);
    if (flushTimer.current === undefined) flushTimer.current = window.setTimeout(() => void flush(), LIKE_FLUSH_MS);
  }, [animations, flush, live]);

  const known = confirmed.sessionId === sessionId ? Math.max(likeCount, confirmed.count) : likeCount;
  return { like, combo, likes: known + unsent };
}
