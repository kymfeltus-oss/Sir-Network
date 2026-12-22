'use client';

import { useEffect, useState } from 'react';

/* Counts post impressions and replay views in the browser. One shared observer watches every post; what it counts is sent
   in batches with sendBeacon, so nothing here waits on the network or delays a page. A failed batch is simply lost. */

/** An impression: half the post (or half the screen, for a tall post) in view for one second. Once per post per page load. */
const VISIBLE_MS = 1_000;
const BATCH_MS = 10_000;
const BATCH_SIZE = 50;
/** A replay view: the player loaded and stayed on screen this long. Once per replay per page load. */
const REPLAY_MS = 10_000;

const counted = new Set<number>();
const queue: number[] = [];
const elements = new Map<Element, number>();
const timers = new Map<Element, number>();
const refs = new Map<number, (element: Element | null) => (() => void) | undefined>();
let observer: IntersectionObserver | null = null;
let batchTimer: number | undefined;

function send(body: { posts?: number[]; replay?: number }) {
  const blob = new Blob([JSON.stringify(body)], { type: 'application/json' });
  navigator.sendBeacon?.('/api/views', blob);
}

function flush() {
  window.clearTimeout(batchTimer);
  batchTimer = undefined;
  while (queue.length) send({ posts: queue.splice(0, BATCH_SIZE) });
}

function forget(element: Element) {
  window.clearTimeout(timers.get(element));
  timers.delete(element);
}

function count(element: Element) {
  timers.delete(element);
  const id = elements.get(element);
  if (id === undefined || counted.has(id) || document.hidden) return;
  counted.add(id);
  observer?.unobserve(element);
  queue.push(id);
  batchTimer ??= window.setTimeout(flush, BATCH_MS);
}

function start() {
  if (observer || typeof IntersectionObserver === 'undefined') return;
  observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const visible = entry.intersectionRatio >= 0.5 || entry.intersectionRect.height >= window.innerHeight / 2;
      if (!visible || document.hidden) forget(entry.target);
      else if (!timers.has(entry.target)) timers.set(entry.target, window.setTimeout(count, VISIBLE_MS, entry.target));
    }
  }, { threshold: [0, 0.1, 0.25, 0.5, 0.75] });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { flush(); return; }
    // Back on this tab: observe again so posts already on screen are looked at.
    for (const [element, id] of elements) if (!counted.has(id)) { observer?.unobserve(element); observer?.observe(element); }
  });
  window.addEventListener('pagehide', flush);
}

/** `ref={impressionRef(post.id)}` on a post's element. The same function every time, so a re-render does not restart it. */
export function impressionRef(id: number) {
  let ref = refs.get(id);
  if (!ref) {
    ref = element => {
      if (!element || counted.has(id)) return undefined;
      start();
      elements.set(element, id);
      observer?.observe(element);
      return () => { forget(element); elements.delete(element); observer?.unobserve(element); };
    };
    refs.set(id, ref);
  }
  return ref;
}

const countedReplays = new Set<number>();

/** Returns the player's "ready" handler for the replay on screen. */
export function useReplayView(id: number | undefined) {
  const [readyId, setReadyId] = useState<number>();
  useEffect(() => {
    if (!id || readyId !== id || countedReplays.has(id)) return;
    let seconds = 0;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      seconds += 1;
      if (seconds * 1000 < REPLAY_MS) return;
      window.clearInterval(timer);
      if (countedReplays.has(id)) return;
      countedReplays.add(id);
      send({ replay: id });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [id, readyId]);
  return () => setReadyId(id);
}
