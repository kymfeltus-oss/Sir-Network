"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { StageSource } from "./StageMixer";
import { StageRecorder, recorderType } from "./StageRecorder";
import { Moments, type Activity } from "./moments";
import type { SavedLive } from "./store";

const LOW_SPACE_BYTES = 3e9;
const GATE_CHECK_MS = 60_000;
/** A missed status check can look like the end of the live for a moment. Nothing is recorded meanwhile. */
const OFF_AIR_MS = 9_000;

/* Saves every live on this device by itself: starts when the broadcast is on air, finishes when it ends or the camera
   stops, then hands over the finished live (`ended`) so the page can ask whether to publish it.
   `activity` is what the audience is doing now (null until known); its busiest stretch is noted with the live. */
export function useLiveRecording(onAir: boolean, source: StageSource, activity: Activity[] | null) {
  const recorderRef = useRef<StageRecorder | null>(null);
  const offAirTimer = useRef<number | undefined>(undefined);
  const [run, setRun] = useState(false);
  const sourceRef = useRef(source);
  useEffect(() => { sourceRef.current = source; });
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const [ended, setEnded] = useState<SavedLive | null>(null);

  const stop = useCallback(async () => {
    const recorder = recorderRef.current;
    if (!recorder) return;
    setSaving(false);
    try {
      const live = await recorder.stop();
      if (recorderRef.current === recorder) { recorderRef.current = null; if (live) setEnded(live); }
    } catch {
      if (recorderRef.current === recorder) recorderRef.current = null;
      setProblem("The end of this live could not be saved. Look in the admin hub for the part that was.");
    }
  }, []);

  /** The host ended the live: no gap to wait out, so a live started right after gets a recording of its own. */
  const end = useCallback(() => {
    window.clearTimeout(offAirTimer.current);
    setRun(false);
    return stop();
  }, [stop]);

  // `run` is the whole live, brief gaps included; the recorder pauses in the gaps.
  useEffect(() => {
    if (onAir) { setRun(true); recorderRef.current?.resume(); return; }
    recorderRef.current?.pause();
    offAirTimer.current = window.setTimeout(() => setRun(false), recorderRef.current ? OFF_AIR_MS : 0);
    return () => window.clearTimeout(offAirTimer.current);
  }, [onAir]);

  useEffect(() => {
    if (!run) return;
    setProblem("");
    if (!recorderType()) { setProblem("This browser cannot save the live. Use Chrome, Edge or Safari to keep a recording."); return; }
    let recorder: StageRecorder;
    try {
      const title = `Live on ${new Date().toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })}`;
      recorder = new StageRecorder({ host: () => sourceRef.current.host(), guests: () => sourceRef.current.guests() }, { title, minTierRank: 0 }, (message) => { setSaving(false); setProblem(message); });
    } catch {
      setProblem("This live is not being saved: recording could not start on this device.");
      return;
    }
    recorderRef.current = recorder;
    setEnded(null);
    setSaving(true);
    void navigator.storage?.persist?.().catch(() => undefined);
    void navigator.storage?.estimate?.().then(({ quota = 0, usage = 0 }) => {
      if (recorderRef.current === recorder && quota - usage < LOW_SPACE_BYTES) setProblem("This device is low on space. A long live may not be saved in full.");
    }).catch(() => undefined);
    // The members-only choice goes back to public when the broadcast ends, so it is noted while the live runs.
    const readGate = () => void fetch("/api/society/live", { credentials: "include", cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((body: { minTierRank?: unknown } | null) => {
        const rank = Number(body?.minTierRank);
        if (Number.isInteger(rank) && rank >= 0 && rank <= 3) recorder.live.minTierRank = Math.max(recorder.live.minTierRank, rank);
      }).catch(() => undefined);
    readGate();
    const gateTimer = window.setInterval(readGate, GATE_CHECK_MS);
    return () => { window.clearInterval(gateTimer); void stop(); };
  }, [run, stop]);

  const seen = useRef<Set<string> | null>(null);
  const moments = useRef<{ recorder: StageRecorder; found: Moments } | null>(null);
  useEffect(() => {
    if (!activity) { seen.current = null; return; }
    const known = seen.current;
    const fresh = known ? activity.filter((item) => !known.has(item.id)) : [];
    seen.current = known ?? new Set();
    for (const item of activity) seen.current.add(item.id);
    // What was there on arrival, or came before the recording, has no place in it.
    const recorder = recorderRef.current;
    if (!recorder || !fresh.length) return;
    if (moments.current?.recorder !== recorder) moments.current = { recorder, found: new Moments() };
    const { found } = moments.current;
    const now = recorder.elapsed();
    const newest = Math.max(...fresh.map((item) => item.at));
    for (const item of fresh) found.add(now - (newest - item.at), item.weight);
    recorder.live.peakMs = found.peak();
  }, [activity]);

  const dismiss = useCallback(() => setEnded(null), []);
  return { saving, problem, ended, stop: end, dismiss };
}
