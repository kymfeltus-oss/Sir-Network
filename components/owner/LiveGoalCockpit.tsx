"use client";

import { Crown, Eye, Heart, VideoOff } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import DirectCameraViewer from "@/app/live/players/DirectCameraViewer";
import HlsViewer from "@/app/live/players/HlsViewer";
import { goalFont } from "@/app/live/overlay/liveFont";
import GoalProgress from "@/components/live-social/GoalProgress";
import { EMPTY_LIVE_GAME, GOAL_TARGET_MAX_CENTS, GOAL_TARGET_MIN_CENTS, GOAL_TITLE_MAX, LIKE_MILESTONE_STEP, formatCount, formatDollars, goalPercent, hasGoal, nextLikeMilestone, normalizeLiveGame, parseDollars, type LiveGame } from "@/lib/live/goal";
import styles from "./LiveGoalCockpit.module.css";

type Monitor = { live: boolean; sessionId: string | null; viewers: number; cameraChannel: string | null; playbackUrl: string | null; game: LiveGame };
type Action = "update" | "next" | "reset";

const OFFLINE: Monitor = { live: false, sessionId: null, viewers: 0, cameraChannel: null, playbackUrl: null, game: EMPTY_LIVE_GAME };
const POLL_MS = 2_000;
const CONFIRM_RESET_MS = 5_000;
const SAVED: Record<Action, string> = { update: "Goal updated.", next: "Next goal started from $0.", reset: "Raised amount reset to $0." };

/* The top of the cockpit: the live picture with its counts, the gift goal controls, and the like and gifter cards. It
   reads the same live session values the viewer room does. */
export default function LiveGoalCockpit() {
  const [monitor, setMonitor] = useState<Monitor>(OFFLINE);
  const [loadError, setLoadError] = useState("");
  // What the host is typing; null shows the saved goal.
  const [title, setTitle] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  // A poll that began before a save must not put the old goal back on screen.
  const writes = useRef(0);

  const load = useCallback(async () => {
    const started = writes.current;
    try {
      const response = await fetch("/api/owner/live/goal", { credentials: "include", cache: "no-store" });
      const body = await response.json().catch(() => ({})) as Partial<Monitor> & { error?: string };
      if (!response.ok) throw new Error(body.error || "The live monitor is unavailable.");
      if (started !== writes.current) return;
      setMonitor({ live: Boolean(body.live), sessionId: body.sessionId ?? null, viewers: Number(body.viewers) || 0, cameraChannel: body.cameraChannel ?? null, playbackUrl: body.playbackUrl ?? null, game: normalizeLiveGame(body.game) });
      setLoadError("");
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : "The live monitor is unavailable.");
    }
  }, []);

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    const poll = async () => {
      if (!document.hidden) await load();
      if (!stopped) timer = window.setTimeout(() => void poll(), POLL_MS);
    };
    void poll();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [load]);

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

  async function change(action: Action) {
    setNotice(null);
    const targetCents = parseDollars(targetValue);
    if (action !== "reset") {
      if (!titleValue.trim()) { setNotice({ text: "Enter a goal title.", error: true }); return; }
      if (targetCents === null || targetCents < GOAL_TARGET_MIN_CENTS || targetCents > GOAL_TARGET_MAX_CENTS) { setNotice({ text: "Enter a target from $1 to $1,000,000.", error: true }); return; }
    }
    setBusy(action);
    writes.current += 1;
    try {
      const response = await fetch("/api/owner/live/goal", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(action === "reset" ? { action } : { action, title: titleValue.trim(), targetCents }) });
      const body = await response.json().catch(() => ({})) as { game?: unknown; error?: string };
      if (!response.ok) throw new Error(body.error || "The gift goal was not saved.");
      setMonitor(current => ({ ...current, game: normalizeLiveGame(body.game) }));
      if (action !== "reset") { setTitle(null); setTarget(null); }
      setNotice({ text: SAVED[action], error: false });
    } catch (cause) {
      setNotice({ text: cause instanceof Error ? cause.message : "The gift goal was not saved.", error: true });
    } finally {
      writes.current += 1;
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

  const disabled = !ready || busy !== null;
  const nextLikes = nextLikeMilestone(game.likeCount);

  return <section className={`${styles.cockpit} ${goalFont.variable}`} aria-labelledby="owner-cockpit-title">
    <header className={styles.head}>
      <h1 id="owner-cockpit-title">Owner Cockpit</h1>
      <span className={styles.pill} data-live={monitor.live}>{monitor.live ? "LIVE" : "OFF AIR"}</span>
    </header>
    {loadError ? <p className={styles.loadError} role="status">{loadError}</p> : null}

    <div className={styles.grid}>
      <div className={styles.monitor}>
        {/* Picture only: inert keeps the player's own unmute button from echoing the show into the host's microphone. */}
        <div className={styles.preview} inert aria-label="Live preview">
          {monitor.live && monitor.cameraChannel ? <DirectCameraViewer channel={monitor.cameraChannel} framed={false} immersive />
            : monitor.live && monitor.playbackUrl ? <HlsViewer url={monitor.playbackUrl} framed={false} immersive />
              : <div className={styles.offline}><VideoOff size={24} aria-hidden="true" /><span>{monitor.live ? "Waiting for video" : "Not live"}</span></div>}
        </div>
        <dl className={styles.counts}>
          <div><dt><Eye size={16} aria-hidden="true" />watching</dt><dd>{formatCount(monitor.viewers)}</dd></div>
          <div><dt><Heart size={15} fill="currentColor" aria-hidden="true" />likes</dt><dd>{formatCount(game.likeCount)}</dd></div>
        </dl>
      </div>

      <form className={styles.goal} onSubmit={submit} aria-label="Gift goal controls">
        <label className={styles.field}><span>Goal title</span><input value={titleValue} maxLength={GOAL_TITLE_MAX} onChange={event => setTitle(event.target.value)} placeholder="Community goal" disabled={!ready} /></label>
        <label className={styles.field}><span>Target</span><input value={targetValue} inputMode="decimal" onChange={event => setTarget(event.target.value)} placeholder="$500" disabled={!ready} /></label>
        <label className={styles.field}><span>Raised</span><input value={formatDollars(game.goalCurrentCents)} readOnly tabIndex={-1} /></label>
        <div className={styles.progress}>
          <p><span>{goal ? `${formatDollars(game.goalCurrentCents)} / ${formatDollars(game.goalTargetCents)}` : "No goal set"}</span><b>{goalPercent(game.goalCurrentCents, game.goalTargetCents)}%</b></p>
          <GoalProgress currentCents={game.goalCurrentCents} targetCents={game.goalTargetCents} />
        </div>
        <div className={styles.buttons}>
          <button className={styles.citron} type="submit" disabled={disabled}>{busy === "update" ? "Saving…" : "Update goal"}</button>
          <button className={styles.citron} type="button" onClick={() => void change("next")} disabled={disabled || !goal}>{busy === "next" ? "Starting…" : "Next goal"}</button>
          <button className={styles.reset} type="button" onClick={reset} disabled={disabled || !goal}>{confirmReset ? "Tap to confirm" : busy === "reset" ? "Resetting…" : "Reset"}</button>
        </div>
        <p className={styles.notice} data-error={notice?.error ?? false} role="status">{notice?.text ?? (ready ? "" : "Go live to set a gift goal.")}</p>
      </form>

      <div className={styles.side}>
        <div className={styles.likes}>
          <h2>Live Like Counter</h2>
          <strong>{formatCount(game.likeCount)} <span>{game.likeCount === 1 ? "Like" : "Likes"}</span></strong>
          <p>Next milestone: {nextLikes.toLocaleString("en-US")}</p>
          <div className={styles.likeTrack} role="progressbar" aria-label="Progress to the next like milestone" aria-valuemin={0} aria-valuemax={LIKE_MILESTONE_STEP} aria-valuenow={game.likeCount % LIKE_MILESTONE_STEP}><span style={{ width: `${(game.likeCount % LIKE_MILESTONE_STEP) * 100 / LIKE_MILESTONE_STEP}%` }} /></div>
        </div>
        <div className={styles.gifter}>
          <Crown size={34} aria-hidden="true" />
          <div><h2>Top Gifter</h2>{game.topGifterName ? <><strong>@{game.topGifterName}</strong><p>{formatDollars(game.topGifterCents)} this live</p></> : <p>No gifts yet</p>}</div>
        </div>
        <p className={styles.latest}><span>Latest gift</span>{game.latestGifterName ? `@${game.latestGifterName} · ${formatDollars(game.latestGiftCents)}` : "None yet"}</p>
      </div>
    </div>
  </section>;
}
