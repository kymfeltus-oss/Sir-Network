"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { EMPTY_LIVE_GAME, normalizeLiveGame, type LiveGame } from "@/lib/live/goal";

export type LiveMonitor = { live: boolean; sessionId: string | null; viewers: number; cameraChannel: string | null; playbackUrl: string | null; game: LiveGame };
export type GoalAction = "update" | "next" | "reset";

const OFFLINE: LiveMonitor = { live: false, sessionId: null, viewers: 0, cameraChannel: null, playbackUrl: null, game: EMPTY_LIVE_GAME };
const POLL_MS = 2_000;

/** The broadcast as the viewer room sees it: the picture, the counts and the gift goal of the current live session.
    `loaded` stays false until the first answer, so nothing claims to be off air before that is known. */
export function useLiveMonitor() {
  const [monitor, setMonitor] = useState<LiveMonitor>(OFFLINE);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  // A poll that began before a save must not put the old goal back on screen.
  const writes = useRef(0);

  const refresh = useCallback(async () => {
    const started = writes.current;
    try {
      const response = await fetch("/api/owner/live/goal", { credentials: "include", cache: "no-store" });
      const body = await response.json().catch(() => ({})) as Partial<LiveMonitor> & { error?: string };
      if (!response.ok) throw new Error(body.error || "The live monitor is unavailable.");
      if (started !== writes.current) return;
      setMonitor({ live: Boolean(body.live), sessionId: body.sessionId ?? null, viewers: Number(body.viewers) || 0, cameraChannel: body.cameraChannel ?? null, playbackUrl: body.playbackUrl ?? null, game: normalizeLiveGame(body.game) });
      setLoaded(true);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The live monitor is unavailable.");
    }
  }, []);

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    const poll = async () => {
      if (!document.hidden) await refresh();
      if (!stopped) timer = window.setTimeout(() => void poll(), POLL_MS);
    };
    void poll();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [refresh]);

  const changeGoal = useCallback(async (action: GoalAction, goal?: { title: string; targetCents: number }) => {
    writes.current += 1;
    try {
      const response = await fetch("/api/owner/live/goal", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...goal }) });
      const body = await response.json().catch(() => ({})) as { game?: unknown; error?: string };
      if (!response.ok) throw new Error(body.error || "The gift goal was not saved.");
      setMonitor(current => ({ ...current, game: normalizeLiveGame(body.game) }));
    } finally {
      writes.current += 1;
    }
  }, []);

  return { monitor, loaded, error, refresh, changeGoal };
}
