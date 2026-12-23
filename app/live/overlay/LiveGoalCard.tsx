'use client';

import { Crown, PartyPopper, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import GoalProgress from '../../../components/live-social/GoalProgress';
import { formatDollars, goalPercent, hasGoal, milestonePassed, type GoalMilestone, type LiveGame } from '../../../lib/live/goal';
import { goalFont } from './liveFont';
import type { LiveFeed } from './useLiveFeed';
import styles from './LiveGoalCard.module.css';

type Celebration = { percent: GoalMilestone; sender: string | null };
const CELEBRATION_MS = 12_000;

/* The banner for a gift that carries the goal past a mark. The first snapshot is only the starting point, so marks
   reached before this viewer arrived are not celebrated again. */
function useCelebration(feed: LiveFeed, loaded: boolean) {
  const [celebration, setCelebration] = useState<Celebration | null>(null);
  const previous = useRef<{ sessionId: string | null; game: LiveGame } | null>(null);
  useEffect(() => {
    if (!loaded) { previous.current = null; return; }
    const before = previous.current;
    previous.current = { sessionId: feed.sessionId, game: feed.game };
    if (!before || before.sessionId !== feed.sessionId) return;
    const passed = milestonePassed(before.game, feed.game, feed.gifts);
    if (passed) setCelebration(passed);
  }, [feed, loaded]);
  useEffect(() => {
    if (!celebration) return;
    const timer = window.setTimeout(() => setCelebration(null), CELEBRATION_MS);
    return () => window.clearTimeout(timer);
  }, [celebration]);
  return { celebration, dismiss: () => setCelebration(null) };
}

/* Directly under the video: the community gift goal, the milestone banner, and the top and latest gifters. */
export default function LiveGoalCard({ feed, loaded }: { feed: LiveFeed; loaded: boolean }) {
  const { celebration, dismiss } = useCelebration(feed, loaded);
  const { game } = feed;
  const goal = hasGoal(game);
  if (!goal && !game.latestGifterName) return null;
  return <section className={`${styles.card} ${goalFont.variable}`} aria-label="Community gift goal">
    {goal ? <>
      <div className={styles.name}><span className={styles.eyebrow}>Community gift goal</span><h2>{game.goalTitle}</h2></div>
      <div className={styles.amounts}><strong>{formatDollars(game.goalCurrentCents)} / {formatDollars(game.goalTargetCents)}</strong><b>{goalPercent(game.goalCurrentCents, game.goalTargetCents)}%</b></div>
      <div className={styles.bar}><GoalProgress currentCents={game.goalCurrentCents} targetCents={game.goalTargetCents} /></div>
    </> : null}
    <div className={styles.announce} role="status">
      {celebration ? <div className={styles.toast}>
        <PartyPopper size={22} aria-hidden="true" />
        <p><strong>{celebration.percent}% reached!</strong> {celebration.sender ? <>Thank you, <b>@{celebration.sender}</b></> : 'Thank you!'}</p>
        <button type="button" onClick={dismiss} aria-label="Dismiss"><X size={18} aria-hidden="true" /></button>
      </div> : null}
    </div>
    {game.latestGifterName ? <div className={styles.spotlight}>
      <Crown className={styles.crown} size={30} aria-hidden="true" />
      <div>
        {game.topGifterName ? <p className={styles.top}>Top Gifter <strong>@{game.topGifterName}</strong></p> : null}
        <p className={styles.latest}>Latest gift: @{game.latestGifterName} · {formatDollars(game.latestGiftCents)}</p>
      </div>
    </div> : null}
  </section>;
}
