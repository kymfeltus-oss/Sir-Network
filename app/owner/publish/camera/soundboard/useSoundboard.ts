"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SoundboardMixer, loadSound, type MixerHooks, type SoundBuffers } from "./SoundboardMixer";
import { SOUNDS, readVolumes, type SoundId, type Volumes } from "./sounds";

const VOLUMES_KEY = "sir-soundboard-volumes";
const MONITOR_KEY = "sir-soundboard-hear-it";
const INTERRUPTED = "This device interrupted the sound. Your microphone was not affected. Tap a sound to play it again.";

export type Soundboard = ReturnType<typeof useSoundboard>;

/* The soundboard for the camera page. Nothing is made, loaded or changed on air until it is used. */
export function useSoundboard({ microphone, putOnAir, log }: Pick<MixerHooks, "microphone" | "putOnAir" | "log">) {
  const mixerRef = useRef<SoundboardMixer | null>(null);
  const buffersRef = useRef<SoundBuffers>(new Map());
  const [active, setActive] = useState<readonly SoundId[]>([]);
  const activeRef = useRef<readonly SoundId[]>([]);
  const [notice, setNotice] = useState("");
  const [volumes, setVolumes] = useState<Volumes>(() => readVolumes(null));
  const volumesRef = useRef(volumes);
  const [monitor, setMonitorOn] = useState(false);
  const monitorRef = useRef(false);

  useEffect(() => {
    try {
      volumesRef.current = readVolumes(window.localStorage.getItem(VOLUMES_KEY));
      monitorRef.current = window.localStorage.getItem(MONITOR_KEY) === "on";
    } catch { return; }
    setVolumes(volumesRef.current);
    setMonitorOn(monitorRef.current);
  }, []);

  /** Fetches the sounds ahead of the first tap. */
  const prepare = useCallback(() => {
    for (const { id } of SOUNDS) void loadSound(buffersRef.current, id).catch(() => undefined);
  }, []);

  const play = useCallback(async (id: SoundId) => {
    setNotice("");
    try {
      if (mixerRef.current?.broken) {
        mixerRef.current.close();
        mixerRef.current = null;
      }
      if (!mixerRef.current) {
        mixerRef.current = new SoundboardMixer({
          microphone, putOnAir, log,
          onActive: (next) => { activeRef.current = next; setActive(next); },
          onInterrupted: () => setNotice(INTERRUPTED),
        }, buffersRef.current, volumesRef.current);
        mixerRef.current.setMonitor(monitorRef.current);
      }
      await mixerRef.current.play(id);
    } catch (error) {
      log("soundboard-play-failed", { error: error instanceof Error ? error.name : "unknown" });
      setNotice(error instanceof Error && error.message ? error.message : "The sound could not be played.");
    }
  }, [log, microphone, putOnAir]);

  const stopAll = useCallback(() => mixerRef.current?.stopAll(), []);

  /** The first tap plays a sound, the next one stops it. */
  const press = useCallback((id: SoundId) => {
    if (activeRef.current.includes(id)) mixerRef.current?.stop(id);
    else void play(id);
  }, [play]);

  const setVolume = useCallback((id: SoundId, volume: number) => {
    volumesRef.current = { ...volumesRef.current, [id]: volume };
    setVolumes(volumesRef.current);
    mixerRef.current?.setVolume(id, volume);
    try { window.localStorage.setItem(VOLUMES_KEY, JSON.stringify(volumesRef.current)); } catch { /* Kept for this visit only. */ }
  }, []);

  const setMonitor = useCallback((on: boolean) => {
    monitorRef.current = on;
    setMonitorOn(on);
    mixerRef.current?.setMonitor(on);
    try { window.localStorage.setItem(MONITOR_KEY, on ? "on" : "off"); } catch { /* Kept for this visit only. */ }
  }, []);

  const close = useCallback(() => {
    mixerRef.current?.close();
    mixerRef.current = null;
    setNotice("");
  }, []);

  return useMemo(
    () => ({ active, notice, volumes, monitor, prepare, press, stopAll, setVolume, setMonitor, close }),
    [active, notice, volumes, monitor, prepare, press, stopAll, setVolume, setMonitor, close],
  );
}
