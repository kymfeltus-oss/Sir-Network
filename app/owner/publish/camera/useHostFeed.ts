"use client";

import { useEffect, useState } from "react";

/* Chat and gifts for the host screen, read from GET /api/live/feed (Codex Gifts), falling back to
   GET /api/live/chat while the feed is not available. The feed is still being built tonight, so every field is
   read defensively: anything missing or shaped differently is skipped, never invented. */

export type HostFeedItem = {
  id: string;
  kind: "chat" | "gift";
  author: string;
  text: string;
  at: number;
};

export type HostFeed = { items: HostFeedItem[]; viewerCount: number | null; available: boolean };

const POLL_MS = 2_500;
const MAX_ITEMS = 40;

type Json = Record<string, unknown>;

function record(value: unknown): Json | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Json : null;
}

function text(...values: unknown[]): string | null {
  for (const value of values) if (typeof value === "string" && value.trim()) return value.trim();
  return null;
}

function time(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now();
}

function chatItems(list: unknown): HostFeedItem[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry) => {
    const message = record(entry);
    const body = message && text(message.body, message.text, message.message);
    if (!message || !body) return [];
    return [{
      id: `chat-${String(message.id ?? `${message.createdAt}-${body}`)}`,
      kind: "chat" as const,
      author: text(message.author, message.handle, message.name, message.displayName) ?? "Member",
      text: body,
      at: time(message.createdAt ?? message.created ?? message.at),
    }];
  });
}

/* A gift sent during the broadcast: needs a sender and a gift name, so catalog entries are never shown as sends. */
function giftItem(entry: unknown, fallbackId: string): HostFeedItem | null {
  const outer = record(entry);
  if (!outer) return null;
  const payload = record(outer.payload) ?? outer;
  const gift = record(payload.gift);
  const sender = text(payload.senderName, payload.senderHandle, payload.sender, payload.from, payload.author, payload.handle, record(payload.sender)?.name, record(payload.user)?.handle, record(payload.user)?.name);
  const name = text(payload.giftName, payload.giftLabel, gift?.name, gift?.label, typeof payload.gift === "string" ? payload.gift : null);
  if (!sender || !name) return null;
  const quantity = Number(payload.quantity ?? payload.count ?? payload.comboCount ?? 1);
  return {
    id: `gift-${String(outer.id ?? payload.id ?? fallbackId)}`,
    kind: "gift",
    author: sender,
    text: Number.isFinite(quantity) && quantity > 1 ? `sent ${name} ×${quantity}` : `sent ${name}`,
    at: time(outer.createdAt ?? payload.createdAt ?? outer.created ?? payload.at),
  };
}

function giftItems(body: Json): HostFeedItem[] {
  const lists: unknown[] = [];
  for (const key of ["giftEvents", "recentGifts", "giftFeed"]) if (Array.isArray(body[key])) lists.push(...(body[key] as unknown[]));
  if (Array.isArray(body.events)) {
    for (const event of body.events as unknown[]) {
      const type = record(event)?.type;
      if (typeof type === "string" && /gift/i.test(type)) lists.push(event);
    }
  }
  // `gifts` holds the gift catalog today; entries only count if they look like sends (have a sender).
  if (Array.isArray(body.gifts)) lists.push(...(body.gifts as unknown[]));
  return lists.flatMap((entry, index) => {
    const item = giftItem(entry, String(index));
    return item ? [item] : [];
  });
}

export function useHostFeed(active: boolean): HostFeed {
  const [feed, setFeed] = useState<HostFeed>({ items: [], viewerCount: null, available: false });

  useEffect(() => {
    if (!active) {
      setFeed({ items: [], viewerCount: null, available: false });
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let useChatOnly = false;
    const gifts = new Map<string, HostFeedItem>();

    async function poll() {
      if (cancelled) return;
      try {
        let body: Json | null = null;
        if (!useChatOnly) {
          const response = await fetch("/api/live/feed", { cache: "no-store", credentials: "include" });
          if (response.status === 404 || response.status === 501) useChatOnly = true;
          else if (response.ok) body = record(await response.json().catch(() => null));
        }
        if (!body) {
          const response = await fetch("/api/live/chat", { cache: "no-store", credentials: "include" });
          if (response.ok) body = record(await response.json().catch(() => null));
        }
        if (body && !cancelled) {
          for (const item of giftItems(body)) gifts.set(item.id, item);
          const items = [...chatItems(body.messages), ...gifts.values()]
            .sort((a, b) => a.at - b.at)
            .slice(-MAX_ITEMS);
          const count = typeof body.viewerCount === "number" && Number.isFinite(body.viewerCount) ? body.viewerCount : null;
          setFeed({ items, viewerCount: count, available: true });
        }
      } catch {
        // A missed poll keeps the last messages on screen; the next poll catches up.
      }
      if (!cancelled) timer = setTimeout(() => void poll(), POLL_MS);
    }

    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [active]);

  return feed;
}

/* Whether a browser-camera broadcast is on air, from the public live status (polled while the camera is on). */
export function useBroadcastLive(active: boolean, refreshKey: number) {
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!active) {
      setLive(false);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      if (cancelled) return;
      try {
        const response = await fetch("/api/stream/status", { cache: "no-store" });
        if (response.ok) {
          const status = record(await response.json().catch(() => null));
          if (status && !cancelled) setLive(status.isLive === true && status.publishMode === "browser_camera");
        }
      } catch {
        // Keep the last known state through a missed poll.
      }
      if (!cancelled) timer = setTimeout(() => void poll(), 4_000);
    }
    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [active, refreshKey]);
  return live;
}
