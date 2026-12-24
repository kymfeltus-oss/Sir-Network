"use client";

import { useEffect, useState } from "react";
import LiveRoom from "./LiveRoom";
import SocietyLiveGateScreen from "./SocietyLiveGateScreen";

export default function LiveStreamAccessEntry({ minTierRank, nativeApp }: { minTierRank: number; nativeApp: boolean }) {
  const [locked, setLocked] = useState(true);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const response = await fetch("/api/stream/status", { cache: "no-store", credentials: "include" });
        const body = await response.json().catch(() => ({})) as { locked?: boolean };
        if (!cancelled && response.ok && body.locked !== true) setLocked(false);
      } catch {
        // Keep the upgrade screen in place through a transient network failure.
      }
      if (!cancelled) timer = window.setTimeout(() => void poll(), 5_000);
    };
    void poll();
    return () => { cancelled = true; if (timer !== undefined) window.clearTimeout(timer); };
  }, []);

  return locked ? <SocietyLiveGateScreen minTierRank={minTierRank} nativeApp={nativeApp} /> : <LiveRoom />;
}
