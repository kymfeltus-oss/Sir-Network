import { useEffect } from "react";

type AppBridge = { getPlatform?: () => string; nativePromise?: (plugin: string, method: string, options: { on: boolean }) => Promise<unknown> };

/* Android's in-app browser may refuse navigator.wakeLock, so the Android app keeps its own window awake (KeepAwakePlugin.java). */
function keepAndroidAppAwake(on: boolean) {
  const app = (window as unknown as { Capacitor?: AppBridge }).Capacitor;
  if (app?.getPlatform?.() === "android") void app.nativePromise?.("KeepAwake", "set", { on }).catch(() => undefined);
}

/** Keeps the phone's screen on while `active`. Browsers drop the lock when the page is hidden, so it is taken again on return. */
export function useScreenWakeLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    let lock: WakeLockSentinel | null = null;
    let pending = false;
    let stopped = false;

    const acquire = async () => {
      if (stopped || pending || document.visibilityState !== "visible" || (lock && !lock.released)) return;
      pending = true;
      try {
        const next = await navigator.wakeLock?.request("screen");
        if (stopped) void next?.release().catch(() => undefined);
        else lock = next ?? null;
      } catch {
        // Not supported or refused (low battery, for example): the broadcast carries on without it.
      } finally {
        pending = false;
      }
    };
    const onVisible = () => void acquire();
    const letSleep = () => keepAndroidAppAwake(false);

    void acquire();
    keepAndroidAppAwake(true);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pagehide", letSleep);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pagehide", letSleep);
      letSleep();
      void lock?.release().catch(() => undefined);
    };
  }, [active]);
}
