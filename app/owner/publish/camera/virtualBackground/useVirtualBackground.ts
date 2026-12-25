"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { pictureSize } from "../capture";
import type { FinderStatus, VirtualBackgroundEngine } from "./engine";
import { createPlaceholder, type Placeholder } from "./placeholder";
import { DEFAULT_SETTINGS, loadCustomImage, loadSettings, prepareCustomImage, saveCustomImage, saveSettings, type VirtualBackgroundSettings } from "./settings";

const START_TIMEOUT_MS = 25_000;
/** Phones reset the graphics processor now and then. A running background restarts by itself, unless it stopped less
    than this long after the last restart. */
const RESTART_GAP_MS = 30_000;

export type VirtualBackgroundState = "off" | "loading" | "on" | "failed";

type Options = {
  videoRef: RefObject<HTMLVideoElement | null>;
  previewRef: RefObject<HTMLCanvasElement | null>;
  /** The front camera's preview is mirrored; the rear camera's is not. */
  mirrorPreview: boolean;
  /** Publishes the composited track, or the camera's own track when null. */
  publishTrack: (track: MediaStreamTrack | null) => Promise<void>;
  log: (event: string, data?: Record<string, unknown>) => void;
};

/** Owns the virtual background's settings and the engine's life: it runs only between open() and close(), and only
    while the mode is not Off. */
export function useVirtualBackground(options: Options) {
  const optionsRef = useRef(options);
  useEffect(() => { optionsRef.current = options; });
  const engineRef = useRef<VirtualBackgroundEngine | null>(null);
  /** On air whenever a background is chosen but not running. The real room goes out only when the host turns it Off. */
  const placeholderRef = useRef<Placeholder | null>(null);
  const settingsRef = useRef<VirtualBackgroundSettings>(DEFAULT_SETTINGS);
  const customImageRef = useRef<Blob | null>(null);
  const restoredRef = useRef<Promise<void> | null>(null);
  /** Choices made while the saved ones are still being read, which would otherwise undo them. Null from then on. */
  const earlyChangesRef = useRef<Partial<VirtualBackgroundSettings> | null>({});
  const cameraOpenRef = useRef(false);
  const failedRef = useRef(false);
  const restartedAtRef = useRef(-RESTART_GAP_MS);
  const syncRef = useRef<() => Promise<void>>(async () => undefined);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const [settings, setSettings] = useState<VirtualBackgroundSettings>(DEFAULT_SETTINGS);
  const [customImage, setCustomImage] = useState<Blob | null>(null);
  const [state, setState] = useState<VirtualBackgroundState>("off");
  const [notice, setNotice] = useState<string | null>(null);
  const [finder, setFinder] = useState<FinderStatus>("loading");

  const restore = useCallback(() => {
    restoredRef.current ??= (async () => {
      const saved = loadSettings();
      const stored = await loadCustomImage();
      const image = customImageRef.current ?? stored;
      customImageRef.current = image;
      const chosen = { ...saved, ...earlyChangesRef.current };
      const changedEarly = Object.keys(earlyChangesRef.current ?? {}).length > 0;
      earlyChangesRef.current = null;
      // The browser may have cleared the picture but kept the choice.
      settingsRef.current = chosen.mode === "custom" && !image ? { ...chosen, mode: DEFAULT_SETTINGS.mode } : chosen;
      if (changedEarly) saveSettings(settingsRef.current);
      setCustomImage(image);
      setSettings(settingsRef.current);
    })();
    return restoredRef.current;
  }, []);
  useEffect(() => { void restore(); }, [restore]);

  const fail = useCallback((error: unknown) => {
    failedRef.current = true;
    optionsRef.current.log("virtual-background-failed", { error: error instanceof Error ? error.message : "unknown" });
    setState("failed");
    setNotice("The virtual background could not run on this device, so viewers see the SIR. NETWORK screen instead of your room.");
  }, []);

  const showPlaceholder = useCallback(async () => {
    if (!cameraOpenRef.current) return;
    const video = optionsRef.current.videoRef.current;
    const size = pictureSize(video?.videoWidth ?? 0, video?.videoHeight ?? 0);
    placeholderRef.current ??= createPlaceholder(size.width, size.height);
    await optionsRef.current.publishTrack(placeholderRef.current.track);
  }, []);

  const dropPlaceholder = useCallback(() => {
    placeholderRef.current?.stop();
    placeholderRef.current = null;
  }, []);

  const startEngine = useCallback(async () => {
    const { videoRef, previewRef, mirrorPreview } = optionsRef.current;
    const video = videoRef.current;
    const preview = previewRef.current;
    if (!video || !preview) throw new Error("The camera preview is not on the page.");
    const { VirtualBackgroundEngine: Engine } = await import("./engine");
    let timer: number | undefined;
    let expired = false;
    setFinder("loading");
    const creating = Engine.create({
      video,
      preview,
      mirrorPreview,
      settings: settingsRef.current,
      customImage: customImageRef.current,
      onFinder: (status, ms) => {
        setFinder(status);
        optionsRef.current.log("virtual-background-finder", ms === undefined ? { status } : { status, ms });
      },
      onFailure: (error) => {
        engineRef.current = null;
        const now = performance.now();
        const restart = cameraOpenRef.current && now - restartedAtRef.current > RESTART_GAP_MS;
        if (!restart) fail(error);
        if (!cameraOpenRef.current) return;
        const covered = showPlaceholder();
        if (!restart) return;
        restartedAtRef.current = now;
        optionsRef.current.log("virtual-background-restart", { error: error.message });
        const again = () => syncRef.current();
        void covered.then(again, again);
      },
    });
    void creating.then((engine) => { if (expired) engine.destroy(); }, () => undefined);
    try {
      return await Promise.race([
        creating,
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => { expired = true; reject(new Error("Loading timed out.")); }, START_TIMEOUT_MS);
        }),
      ]);
    } finally {
      window.clearTimeout(timer);
    }
  }, [fail, showPlaceholder]);

  /** Brings the engine in line with the camera and the settings. Runs one at a time, in order. */
  const sync = useCallback(() => {
    const wanted = () => cameraOpenRef.current && settingsRef.current.mode !== "off";
    const run = async () => {
      if (!wanted()) {
        const engine = engineRef.current;
        engineRef.current = null;
        if ((engine || placeholderRef.current) && cameraOpenRef.current) await optionsRef.current.publishTrack(null);
        engine?.destroy();
        // Chosen again during the hand-over: the next run puts it back on air.
        dropPlaceholder();
        setState("off");
        return;
      }
      if (engineRef.current) {
        engineRef.current.update({ settings: settingsRef.current, customImage: customImageRef.current, mirrorPreview: optionsRef.current.mirrorPreview });
        return;
      }
      if (failedRef.current) return;
      setState("loading");
      setNotice(null);
      try {
        await showPlaceholder();
        const engine = await startEngine();
        if (!wanted()) {
          // The run that follows this change puts the camera itself on air.
          engine.destroy();
          setState("off");
          return;
        }
        engineRef.current = engine;
        engine.update({ settings: settingsRef.current, customImage: customImageRef.current, mirrorPreview: optionsRef.current.mirrorPreview });
        await optionsRef.current.publishTrack(engine.track);
        // The engine may have failed, or the camera closed, while the track was being handed over.
        if (engineRef.current !== engine) return;
        dropPlaceholder();
        setState("on");
        optionsRef.current.log("virtual-background-on", { mode: settingsRef.current.mode });
      } catch (error) {
        fail(error);
      }
    };
    queueRef.current = queueRef.current.then(run, run);
    return queueRef.current;
  }, [dropPlaceholder, fail, showPlaceholder, startEngine]);

  useEffect(() => { syncRef.current = sync; }, [sync]);

  const { mirrorPreview } = options;
  useEffect(() => { engineRef.current?.update({ mirrorPreview }); }, [mirrorPreview]);

  const update = useCallback((changes: Partial<VirtualBackgroundSettings>) => {
    const modeChanged = changes.mode !== undefined && changes.mode !== settingsRef.current.mode;
    if (earlyChangesRef.current) Object.assign(earlyChangesRef.current, changes);
    settingsRef.current = { ...settingsRef.current, ...changes };
    setSettings(settingsRef.current);
    // Before the saved choices are read, saving would replace them with the defaults; restore() saves these instead.
    if (!earlyChangesRef.current) saveSettings(settingsRef.current);
    if (modeChanged) {
      failedRef.current = false;
      setNotice(null);
    }
    // Slider moves reach a running engine at once; only another mode can start or stop it.
    if (!modeChanged && engineRef.current) engineRef.current.update({ settings: settingsRef.current });
    else if (modeChanged) void sync();
  }, [sync]);

  const chooseImage = useCallback(async (file: File) => {
    setNotice(null);
    try {
      const image = await prepareCustomImage(file);
      customImageRef.current = image;
      setCustomImage(image);
      update({ mode: "custom" });
      engineRef.current?.update({ customImage: image });
      if (!await saveCustomImage(image)) setNotice("This browser would not save the image, so it lasts until you close this page.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "That image could not be used.");
    }
  }, [update]);

  const retry = useCallback(() => {
    failedRef.current = false;
    void sync();
  }, [sync]);

  /** The camera is playing in the preview video: starts the background if one is chosen, and publishes it. */
  const open = useCallback(async () => {
    await restore();
    cameraOpenRef.current = true;
    failedRef.current = false;
    await sync();
  }, [restore, sync]);

  /** The camera stopped or the page is going away: frees the segmenter, WebGL and the canvas now. */
  const close = useCallback(() => {
    cameraOpenRef.current = false;
    engineRef.current?.destroy();
    engineRef.current = null;
    dropPlaceholder();
    setState("off");
  }, [dropPlaceholder]);

  /** Something other than the plain camera is on air. */
  const isPublishing = useCallback(() => engineRef.current !== null || placeholderRef.current !== null, []);

  return { settings, state, finder: state === "on" ? finder : null, notice, customImage, update, chooseImage, retry, open, close, isPublishing };
}
