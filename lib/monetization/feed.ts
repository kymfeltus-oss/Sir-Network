import { readLiveChat, readPinnedLiveChat, type LiveChatMessage } from '@/lib/live/chat';
import { recentLiveReactions } from '@/lib/live/engagement';
import { EMPTY_LIVE_GAME, type LiveGame } from '@/lib/live/goal';
import { readLiveGame } from '@/lib/live/goal-store';
import { countLiveViewers } from '@/lib/live/presence';
import { getActiveLiveSession } from '@/lib/live/session';
import { broadcastIdForSession, broadcastTotals, recentGiftEvents, topSupporters, type GiftEvent } from './gifts';

/* One shared snapshot of the live room for every viewer (chat, gifts, reactions, top supporters). It holds no
   per-user data; clients de-duplicate items by id. A failed read throws: the route answers 503 and clients show the
   error, rather than an empty room or a zero viewer count that looks real. */

export type LiveReactionItem = { id: string; reaction: string; at: number };

export type LiveFeed = {
  live: boolean;
  sessionStatus: string;
  sessionId: string | null;
  broadcastId: number | null;
  title: string;
  chat: LiveChatMessage[];
  /** The host's pinned message, if any; it may be older than every message in `chat`. */
  pinned: LiveChatMessage | null;
  gifts: GiftEvent[];
  reactions: LiveReactionItem[];
  supporters: { sender: string; coins: number; gifts: number }[];
  totals: { coins: number; gifts: number; supporters: number };
  viewerCount: number;
  /** The gift goal, gifter spotlight and like count. */
  game: LiveGame;
  serverTime: number;
};

const REACTION_WINDOW_MS = 10_000;

export async function readLiveFeed(): Promise<LiveFeed> {
  const serverTime = Date.now();
  const session = await getActiveLiveSession();
  if (!session || !['starting', 'live'].includes(session.status)) {
    return { live: false, sessionStatus: session?.status ?? 'offline', sessionId: null, broadcastId: null, title: session?.title ?? '', chat: [], pinned: null, gifts: [], reactions: [], supporters: [], totals: { coins: 0, gifts: 0, supporters: 0 }, viewerCount: 0, game: EMPTY_LIVE_GAME, serverTime };
  }
  const broadcastId = await broadcastIdForSession(session, false);
  const [chat, pinned, gifts, supporters, totals, reactionRows, viewerCount, game] = await Promise.all([
    readLiveChat(),
    readPinnedLiveChat(session.id),
    broadcastId ? recentGiftEvents(broadcastId, 30) : Promise.resolve([]),
    broadcastId ? topSupporters(broadcastId, 3) : Promise.resolve([]),
    broadcastId ? broadcastTotals(broadcastId) : Promise.resolve({ coins: 0, hostCoins: 0, gifts: 0, supporters: 0 }),
    recentLiveReactions(session.id, serverTime - REACTION_WINDOW_MS),
    countLiveViewers(session.id),
    readLiveGame(session.id),
  ]);
  return {
    live: true,
    sessionStatus: session.status,
    sessionId: session.id,
    broadcastId,
    title: session.title,
    chat,
    pinned,
    gifts,
    reactions: reactionRows,
    supporters,
    totals: { coins: totals.coins, gifts: totals.gifts, supporters: totals.supporters },
    viewerCount,
    game,
    serverTime
  };
}
