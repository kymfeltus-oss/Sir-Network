"use client";

import { Crown, Eye, FastForward, Heart, Pencil, RotateCcw } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import GoalProgress from "@/components/live-social/GoalProgress";
import { GOAL_TARGET_MAX_CENTS, GOAL_TARGET_MIN_CENTS, GOAL_TITLE_MAX, formatCount, formatDollars, goalPercent, hasGoal, nextLikeMilestone, parseDollars } from "@/lib/live/goal";
import type { GoalAction, LiveMonitor } from "./useLiveMonitor";
import styles from "./ProductionDashboard.module.css";

const CONFIRM_RESET_MS = 5_000;
const SAVED: Record<GoalAction, string> = { update: "Goal updated.", next: "Next goal started from $0.", reset: "Raised amount reset to $0." };

/** The dashboard's bottom bar: how many watch and like, the gift goal controls, and who gifts. */
export default function LiveEngagement({ monitor, onChangeGoal }: { monitor: LiveMonitor; onChangeGoal: (action: GoalAction, goal?: { title: string; targetCents: number }) => Promise<void> }) {
  // What the host is typing; null shows the saved goal.
  const [title, setTitle] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState<GoalAction | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    if (!confirmReset) return;
    const timer = window.setTimeout(() => setConfirmReset(false), CONFIRM_RESET_MS);
    return () => window.clearTimeout(timer);
  }, [confirmReset]);

  const { game } = monitor;
  const ready = Boolean(monitor.sessionId);
  const goal = hasGoal(game);
  const titleValue = title ?? game.goalTitle ?? "";
  const targetValue = target ?? (game.goalTargetCents ? formatDollars(game.goalTargetCents) : "");
  const disabled = !ready || busy !== null;

  async function change(action: GoalAction) {
    setNotice(null);
    const targetCents = parseDollars(targetValue);
    if (action !== "reset") {
      if (!titleValue.trim()) { setNotice({ text: "Enter a goal title.", error: true }); return; }
      if (targetCents === null || targetCents < GOAL_TARGET_MIN_CENTS || targetCents > GOAL_TARGET_MAX_CENTS) { setNotice({ text: "Enter a target from $1 to $1,000,000.", error: true }); return; }
    }
    setBusy(action);
    try {
      await onChangeGoal(action, action === "reset" ? undefined : { title: titleValue.trim(), targetCents: targetCents as number });
      if (action !== "reset") { setTitle(null); setTarget(null); }
      setNotice({ text: SAVED[action], error: false });
    } catch (cause) {
      setNotice({ text: cause instanceof Error ? cause.message : "The gift goal was not saved.", error: true });
    } finally {
      setBusy(null);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void change("update");
  }

  function reset() {
    if (!confirmReset) { setConfirmReset(true); return; }
    setConfirmReset(false);
    void change("reset");
  }

  return <section className={styles.engagement} aria-labelledby="live-engagement-title">
    <h2 id="live-engagement-title">Live Engagement</h2>
    <div className={`${styles.card} ${styles.engagementCard}`}>
      <dl className={styles.counts}>
        <div><dt><Eye aria-hidden="true" />Watching</dt><dd>{formatCount(monitor.viewers)}</dd></div>
        <div><dt><Heart aria-hidden="true" />Likes</dt><dd>{formatCount(game.likeCount)}</dd><dd className={styles.small}>Next milestone: {nextLikeMilestone(game.likeCount).toLocaleString("en-US")}</dd></div>
      </dl>

      <form className={styles.goal} onSubmit={submit} aria-labelledby="gift-goal-title">
        <div className={styles.goalTop}>
          <div>
            <h3 id="gift-goal-title">Community Gift Goal</h3>
            <p className={styles.goalState}>{goal ? `${formatDollars(game.goalCurrentCents)} of ${formatDollars(game.goalTargetCents)}` : "No goal set"}</p>
          </div>
          <div className={styles.fields}>
            <label><span>Title</span><input value={titleValue} maxLength={GOAL_TITLE_MAX} onChange={event => setTitle(event.target.value)} placeholder="Community goal" disabled={!ready} /></label>
            <label><span>Target</span><input value={targetValue} inputMode="decimal" onChange={event => setTarget(event.target.value)} placeholder="$500" disabled={!ready} /></label>
            <p><span>Raised</span><output>{formatDollars(game.goalCurrentCents)}</output></p>
          </div>
        </div>
        <div className={styles.goalBar}><GoalProgress currentCents={game.goalCurrentCents} targetCents={game.goalTargetCents} /><b>{goalPercent(game.goalCurrentCents, game.goalTargetCents)}%</b></div>
        <div className={styles.goalButtons}>
          <button type="submit" disabled={disabled}><Pencil aria-hidden="true" />{busy === "update" ? "Saving…" : "Update goal"}</button>
          <button type="button" onClick={() => void change("next")} disabled={disabled || !goal}><FastForward aria-hidden="true" />{busy === "next" ? "Starting…" : "Next goal"}</button>
          <button type="button" onClick={reset} disabled={disabled || !goal}><RotateCcw aria-hidden="true" />{confirmReset ? "Tap to confirm" : busy === "reset" ? "Resetting…" : "Reset"}</button>
        </div>
        <p className={styles.goalNotice} data-error={notice?.error ?? false} role="status">{notice?.text ?? (ready ? "" : "Go live to set a gift goal.")}</p>
      </form>

      <div className={styles.gifter}>
        <div><Crown aria-hidden="true" /><div><h3>Top Gifter</h3><p>{game.topGifterName ? <><strong>@{game.topGifterName}</strong> · {formatDollars(game.topGifterCents)}</> : "No gifts yet"}</p></div></div>
        <p>Latest gift: {game.latestGifterName ? <><strong>@{game.latestGifterName}</strong> · {formatDollars(game.latestGiftCents)}</> : "None yet"}</p>
      </div>
    </div>
  </section>;
}
