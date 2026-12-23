"use client";

import { useEffect, useRef, useState } from "react";
import { Volume2, VolumeX } from "lucide-react";
import { isSpeaking, type MotionCaption } from "@/lib/owner/broadcast-motion";
import { cohostAudio, unlockCohostAudio } from "./cohostAudio";
import styles from "./BroadcastMotion.module.css";

const SAVED = "sir-cohost-sound";
/** Later than this into a line, a viewer joins it where it is; any less and the first word would be cut. */
const JOIN_MS = 600;

type Saved = { volume: number; muted: boolean };

function readSaved(): Saved {
  try {
    const { volume, muted } = JSON.parse(window.localStorage.getItem(SAVED) ?? "{}") as Partial<Saved>;
    return { volume: typeof volume === "number" && volume >= 0 && volume <= 1 ? volume : 1, muted: muted === true };
  } catch { return { volume: 1, muted: false }; }
}

/** iPhones and iPads keep volume to their own buttons. */
function canSetVolume() {
  const probe = new Audio();
  probe.volume = 0.5;
  return probe.volume === 0.5;
}

/** Plays the co-host's voice for a viewer, with their mute and volume. `soundOn` is whether they turned the live's sound on. */
export default function CohostSound({ name, caption, now, soundOn }: { name: string; caption: MotionCaption | null; now: number; soundOn: boolean }) {
  const [saved, setSaved] = useState(readSaved);
  const [volumeWorks] = useState(canSetVolume);
  // Set by a tap here: true turns the co-host on by itself, false means the browser refused to start it.
  const [own, setOwn] = useState<boolean | null>(null);
  const url = caption?.audioUrl ?? null, startsAt = caption?.startsAt ?? 0;
  const audible = !saved.muted && (own ?? soundOn);
  const speaking = isSpeaking(caption, now);
  const clock = useRef(now);
  useEffect(() => { clock.current = now; }, [now]);

  const change = (next: Saved) => {
    unlockCohostAudio();
    setSaved(next);
    setOwn(next.muted ? null : true);
    try { window.localStorage.setItem(SAVED, JSON.stringify(next)); } catch { /* Private windows can refuse; it still works for this visit. */ }
  };

  useEffect(() => { cohostAudio().volume = saved.volume; }, [saved.volume]);
  // Loaded ahead of its start, and only for someone who will hear it. Runs again, and stops it, when the line is taken off.
  useEffect(() => {
    if (!url || !audible) return;
    const audio = cohostAudio();
    audio.src = url;
    audio.load();
    return () => audio.pause();
  }, [url, audible]);
  // The clip ends by itself, so its last word is never cut by this screen's clock.
  useEffect(() => {
    if (!speaking || !audible) return;
    const audio = cohostAudio(), into = clock.current - startsAt;
    if (into > JOIN_MS) audio.currentTime = into / 1000;
    audio.play().catch((error) => { if (error instanceof Error && error.name === "NotAllowedError") setOwn(false); });
  }, [speaking, audible, startsAt]);

  return (
    <div className={styles.sound} role="group" aria-label={`${name} sound`}>
      <button type="button" aria-label={audible ? `Mute ${name}` : `Turn on ${name}'s voice`} onClick={() => change({ ...saved, muted: audible, volume: saved.volume || 1 })}>{audible ? <Volume2 aria-hidden="true" /> : <VolumeX aria-hidden="true" />}</button>
      {volumeWorks ? <input type="range" min={0} max={1} step={0.05} value={audible ? saved.volume : 0} aria-label={`${name} volume`} onChange={(event) => { const volume = Number(event.target.value); change({ volume: volume || saved.volume, muted: !volume }); }} /> : null}
    </div>
  );
}
