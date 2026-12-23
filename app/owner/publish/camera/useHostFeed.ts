"use client";

import { useEffect, useState } from "react";
import { normalizeGifts, normalizePinned, normalizeReactions, normalizeSupporters, type LiveChatItem, type LiveGiftItem, type LiveReactionItem, type Supporter } from "@/app/live/overlay/useLiveFeed";

/* Chat, gifts, reactions and room events for the host screen, from GET /api/live/feed.
   - chat, gifts and reactions come from the feed's snapshot (`chat`, `gifts`, `reactions`);
   - room events (guest requests, admissions, chat settings) come from live_session_events through the feed's
     cursor: each poll passes the previous `eventsCursor` as `after`, so only new events arrive and none replay;
   - a failed poll keeps what is on screen and sets `error`, so the host can see the feed is behind.
   `gifts`, `reactions`, `supporters`, `totals` and `pinned` are the snapshot in the viewer room's shapes, for the shared
   overlay pieces (GiftAnimationLayer, LiveGiftDrawer, LiveChatOverlay). */

export type HostFeedItem = {
  id: string;
  kind: "chat" | "gift" | "event";
  author: string;
  text: string;
  at: number;
};

export type HostFeed = {
  items: HostFeedItem[];
  gifts: LiveGiftItem[];
  reactions: LiveReactionItem[];
  supporters: Supporter[];
  totals: { coins: number; gifts: number };
  pinned: LiveChatItem | null;
  viewerCount: number | null;
  available: boolean;
  error: string | null;
};

const POLL_MS = 2_500;
const MAX_ITEMS = 40;
const EMPTY_HOST_FEED: HostFeed = { items: [], gifts: [], reactions: [], supporters: [], totals: { coins: 0, gifts: 0 }, pinned: null, viewerCount: null, available: false, error: null };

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
    const body = message && text(message.body);
    if (!message || !body) return [];
    return [{ id: `chat-${String(message.id)}`, kind: "chat" as const, author: text(message.author) ?? "Member", text: body, at: time(message.createdAt ?? message.created) }];
  });
}

/* Gift events sent during the broadcast (lib/monetization/gifts.ts GiftEvent). */
function giftItems(list: unknown): HostFeedItem[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry) => {
    const gift = record(entry);
    const sender = gift && text(gift.sender);
    const name = gift && text(gift.giftName);
    if (!gift || !sender || !name) return [];
    const quantity = Number(gift.quantity ?? 1);
    return [{ id: `gift-${String(gift.id)}`, kind: "gift" as const, author: sender, text: Number.isFinite(quantity) && quantity > 1 ? `sent ${name} ×${quantity}` : `sent ${name}`, at: time(gift.created ?? gift.createdAt) }];
  });
}

/* Room events worth a line in the host's feed. Chat, gift and reaction events are skipped: the snapshot already
   carries them with sender names. Guest names come from the request event and are remembered for later lines. */
function eventItem(entry: unknown, guestNames: Map<string, string>): HostFeedItem | null {
  const event = record(entry);
  if (!event || typeof event.type !== "string") return null;
  const payload = record(event.payload) ?? {};
  const participantId = typeof event.participantId === "string" ? event.participantId : "";
  const guest = () => guestNames.get(participantId) ?? "A guest";
  let author: string;
  let line: string;
  switch (event.type) {
    case "live.guest.requested":
      author = text(payload.displayName) ?? "A viewer";
      if (participantId) guestNames.set(participantId, author);
      line = "asked to join as a guest";
      break;
    case "live.guest.admitted": author = guest(); line = "was admitted to the stage"; break;
    case "live.guest.connected": author = guest(); line = "joined the stage"; break;
    case "live.guest.left": author = guest(); line = "left the stage"; break;
    case "live.guest.declined": author = guest(); line = "was not brought on this time"; break;
    case "live.guest.cancelled": author = guest(); line = "is no longer asking to join"; break;
    case "live.guest.removed": author = guest(); line = "was removed from the stage"; break;
    case "live.chat.settings_changed": {
      const slow = Number(payload.slowModeSeconds) || 0;
      author = "Chat";
      line = payload.enabled === false ? "was turned off" : payload.readOnly === true ? "is read-only" : slow > 0 ? `slow mode is ${slow}s` : "settings were updated";
      break;
    }
    default:
      return null;
  }
  return { id: `event-${String(event.id)}`, kind: "event", author, text: line, at: time(event.createdAt) };
}

export function useHostFeed(active: boolean): HostFeed {
  const [feed, setFeed] = useState<HostFeed>(EMPTY_HOST_FEED);

  useEffect(() => {
    if (!active) {
      setFeed(EMPTY_HOST_FEED);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cursor: number | null = null;
    const gifts = new Map<string, HostFeedItem>();
    const events = new Map<string, HostFeedItem>();
    const guestNames = new Map<string, string>();

    async function poll() {
      if (cancelled) return;
      try {
        const response = await fetch(cursor === null ? "/api/live/feed" : `/api/live/feed?after=${cursor}`, { cache: "no-store", credentials: "include" });
        const body = record(await response.json().catch(() => null));
        if (!response.ok || !body) throw new Error(text(body?.error, body?.detail) ?? `Live feed unavailable (HTTP ${response.status}).`);
        if (!cancelled) {
          if (typeof body.eventsCursor === "number" && Number.isFinite(body.eventsCursor)) cursor = body.eventsCursor;
          for (const item of giftItems(body.gifts)) gifts.set(item.id, item);
          if (Array.isArray(body.events)) for (const entry of body.events) {
            const item = eventItem(entry, guestNames);
            if (item) events.set(item.id, item);
          }
          const items = [...chatItems(body.chat), ...gifts.values(), ...events.values()].sort((a, b) => a.at - b.at).slice(-MAX_ITEMS);
          const count = typeof body.viewerCount === "number" && Number.isFinite(body.viewerCount) ? body.viewerCount : null;
          const totals = record(body.totals);
          setFeed({
            items,
            gifts: normalizeGifts(body.gifts),
            reactions: normalizeReactions(body.reactions),
            supporters: normalizeSupporters(body.supporters),
            totals: { coins: Number(totals?.coins) || 0, gifts: Number(totals?.gifts) || 0 },
            pinned: normalizePinned(body.pinned),
            viewerCount: count,
            available: true,
            error: null,
          });
        }
      } catch (error) {
        // Keep what is on screen, and say the feed is behind; the next poll catches up.
        if (!cancelled) setFeed((current) => ({ ...current, error: error instanceof Error ? error.message : "Live feed unavailable." }));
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
