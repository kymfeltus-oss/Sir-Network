"use client";

import { AudioLines, Eye, Flame, Hand, Laugh, Music, Sparkles, Square, X, Zap, type LucideIcon } from "lucide-react";
import { SOUNDS, type SoundId } from "@/app/owner/publish/camera/soundboard/sounds";
import type { Soundboard } from "@/app/owner/publish/camera/soundboard/useSoundboard";
import styles from "./SoundboardPanel.module.css";

const ICONS: Record<SoundId, LucideIcon> = {
  "praise-break": Flame, "praise-teaser": Music, applause: Hand, ooooh: Eye, ahhhh: Sparkles, laughter: Laugh, gasp: Zap,
};

/** What is playing, with Stop All. The camera page shows it whether or not the panel is open. */
export function SoundboardStatus({ soundboard }: { soundboard: Soundboard }) {
  const { active, notice, stopAll } = soundboard;
  if (!active.length) return notice ? <p className={styles.notice} role="alert">{notice}</p> : null;
  return (
    <div className={styles.status}>
      <span role="status"><AudioLines size={18} aria-hidden="true" /><b>{SOUNDS.filter((sound) => active.includes(sound.id)).map((sound) => sound.name).join(" + ")}</b></span>
      <button type="button" className={styles.stop} onClick={stopAll}><Square size={13} aria-hidden="true" />Stop All</button>
    </div>
  );
}

export default function SoundboardPanel({ id, soundboard, ready, onClose }: { id: string; soundboard: Soundboard; ready: boolean; onClose: () => void }) {
  const { active, volumes } = soundboard;
  return (
    <section id={id} className={styles.panel} aria-label="Sounds">
      <header>
        <h2>Sounds</h2>
        <button type="button" className={styles.close} onClick={onClose} aria-label="Close sounds"><X size={18} aria-hidden="true" /></button>
      </header>
      {ready ? null : <p className={styles.note}>Start the camera to play sounds.</p>}
      {soundboard.notice ? <p className={styles.notice} role="alert">{soundboard.notice}</p> : null}
      <ul>
        {SOUNDS.map((sound) => {
          const playing = active.includes(sound.id);
          const Icon = playing ? Square : ICONS[sound.id];
          const volume = Math.round(volumes[sound.id] * 100);
          return (
            <li key={sound.id} className={playing ? styles.playing : undefined}>
              <button type="button" className={styles.play} disabled={!ready} aria-label={playing ? `Stop ${sound.name}` : sound.name} onClick={() => soundboard.press(sound.id)}>
                <Icon size={20} aria-hidden="true" />
                <strong>{sound.name}</strong>
              </button>
              <input type="range" min={0} max={100} step={1} value={volume} aria-label={`${sound.name} volume`} aria-valuetext={`${volume}%`} onChange={(event) => soundboard.setVolume(sound.id, Number(event.target.value) / 100)} />
            </li>
          );
        })}
      </ul>
      <label className={styles.monitor}>
        <span>Hear it myself<small>Use headphones, or your microphone may pick it up.</small></span>
        <input type="checkbox" checked={soundboard.monitor} onChange={(event) => soundboard.setMonitor(event.target.checked)} />
      </label>
      <div className={styles.foot}>
        <button type="button" className={styles.stop} disabled={!active.length} onClick={soundboard.stopAll}><Square size={13} aria-hidden="true" />Stop All</button>
      </div>
    </section>
  );
}
