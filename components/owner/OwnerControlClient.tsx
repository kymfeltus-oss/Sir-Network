"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import OwnerControlDashboard from "@/components/owner/OwnerControlDashboard";
import { mergeSnapshot } from "@/lib/owner/merge-snapshot";
import type { OwnerBroadcastSnapshot } from "@/lib/owner/contracts";

const POLL_MS = 4_000;
/** A full check waits on the feeds and on vMix, each of which may take several seconds to give up. */
const CHECK_TIMEOUT_MS = 30_000;

const EMPTY_SNAPSHOT: OwnerBroadcastSnapshot = {
  capturedAt: "",
  checkedAt: null,
  // Keep the server and first client render deterministic. The real schedule
  // is loaded after mount from /api/owner/broadcast.
  eventPhase: {
    phase: "idle",
    startTime: null,
    endTime: null,
    scheduleTimezone: null,
  },
  publish: { mode: "none", status: "offline", errorMessage: null },
  playback: {
    status: "unconfigured",
    hlsUrl: null,
    manifestReachable: null,
    errorMessage: null,
  },
  feed: {
    activeSource: "offline",
    primary: { hlsUrl: null, manifestReachable: null, detail: null },
    backup: { hlsUrl: null, manifestReachable: null, detail: null },
  },
  preflight: [],
  publisherSessionId: null,
  publisherChannel: null,
  vmix: null,
};

type BroadcastResponse = {
  snapshot?: OwnerBroadcastSnapshot;
  error?: string;
  message?: string;
  ok?: boolean;
  blocked?: boolean;
};

export default function OwnerControlClient() {
  const [snapshot, setSnapshot] = useState<OwnerBroadcastSnapshot>(EMPTY_SNAPSHOT);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionPending, setActionPending] = useState(false);
  const snapshotInFlightRef = useRef(false);

  const applySnapshot = useCallback((next: OwnerBroadcastSnapshot) => setSnapshot((current) => mergeSnapshot(current, next)), []);

  const loadSnapshot = useCallback(async (silent = false) => {
    if (snapshotInFlightRef.current) return;
    snapshotInFlightRef.current = true;
    const controller = new AbortController();
    const abortTimer = window.setTimeout(() => controller.abort(), 5_000);
    if (!silent) setLoading(true);
    try {
      const response = await fetch("/api/owner/broadcast", {
        credentials: "include",
        cache: "no-store",
        signal: controller.signal,
      });

      if (response.status === 401 || response.status === 403) {
        setError("Owner access denied. Sign in with an ADMIN_EMAILS account.");
        return;
      }

      if (!response.ok) {
        throw new Error("Unable to load broadcast snapshot.");
      }

      const data = (await response.json()) as BroadcastResponse;
      if (data.snapshot) applySnapshot(data.snapshot);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Load failed.");
    } finally {
      window.clearTimeout(abortTimer);
      snapshotInFlightRef.current = false;
      if (!silent) setLoading(false);
    }
  }, [applySnapshot]);

  /** Refresh: checks the feeds, vMix and preflight again as well as the status. */
  const runCheck = useCallback(async () => {
    setActionPending(true);
    setActionMessage(null);
    setLoading(true);
    try {
      const response = await fetch("/api/owner/broadcast?check=1", { credentials: "include", cache: "no-store", signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
      const data = (await response.json()) as BroadcastResponse;
      if (!response.ok || !data.snapshot) {
        setActionMessage(data.error ?? data.message ?? "Refresh failed.");
        return;
      }
      applySnapshot(data.snapshot);
    } catch {
      setActionMessage("Refresh failed. The results on screen are from the last check.");
    } finally {
      setLoading(false);
      setActionPending(false);
    }
  }, [applySnapshot]);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const schedule = () => {
      if (cancelled) return;
      timer = window.setTimeout(async () => {
        await loadSnapshot(true);
        schedule();
      }, POLL_MS);
    };
    void loadSnapshot().finally(schedule);
    const refreshFromCameraPage = () => void loadSnapshot(true);
    window.addEventListener("owner-camera-session-updated", refreshFromCameraPage);
    const channel = "BroadcastChannel" in window ? new BroadcastChannel("sir-owner-broadcast-state") : null;
    channel?.addEventListener("message", refreshFromCameraPage);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener("owner-camera-session-updated", refreshFromCameraPage);
      channel?.removeEventListener("message", refreshFromCameraPage);
      channel?.close();
    };
  }, [loadSnapshot]);

  const runPreflight = useCallback(
    async (mode: "external_hls" | "rtmp_encoder" | "browser_camera") => {
      setActionPending(true);
      setActionMessage(null);
      try {
        const response = await fetch("/api/owner/broadcast/preflight", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode }),
        });
        const data = (await response.json()) as BroadcastResponse;
        if (!response.ok) {
          setActionMessage(data.error ?? data.message ?? "Preflight request failed.");
          return;
        }
        if (data.snapshot) applySnapshot(data.snapshot);
        setActionMessage(
          data.blocked ? "Preflight has blockers — review checks above." : "Preflight complete.",
        );
      } catch {
        setActionMessage("Preflight request failed.");
      } finally {
        setActionPending(false);
      }
    },
    [applySnapshot],
  );

  const runGoLive = useCallback(
    async (mode: "external_hls" | "rtmp_encoder" | "browser_camera") => {
      setActionPending(true);
      setActionMessage(null);
      try {
        const response = await fetch("/api/owner/broadcast/go-live", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode, confirm: true }),
        });
        const data = (await response.json()) as BroadcastResponse;
        if (!response.ok) {
          setActionMessage(data.error ?? data.message ?? "Go-live request failed.");
          return;
        }
        if (data.snapshot) applySnapshot(data.snapshot);
        setActionMessage(data.message ?? (data.ok ? "Go-live succeeded." : "Go-live blocked."));
      } catch {
        setActionMessage("Go-live request failed.");
      } finally {
        setActionPending(false);
      }
    },
    [applySnapshot],
  );

  const runEnd = useCallback(async () => {
    setActionPending(true);
    setActionMessage(null);
    try {
      const response = await fetch("/api/owner/broadcast/end", {
        method: "POST",
        credentials: "include",
      });
      const data = (await response.json()) as BroadcastResponse;
      if (!response.ok) {
        setActionMessage(data.error ?? data.message ?? "End broadcast request failed.");
        return;
      }
      if (data.snapshot) applySnapshot(data.snapshot);
      setActionMessage(data.message ?? (data.ok ? "Broadcast ended." : "End blocked."));
    } catch {
      setActionMessage("End broadcast request failed.");
    } finally {
      setActionPending(false);
    }
  }, [applySnapshot]);

  const runVmixCommand = useCallback(async (functionName: string) => {
    setActionPending(true);
    setActionMessage(null);
    try {
      const response = await fetch("/api/owner/vmix/command", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ function: functionName }),
      });
      const data = (await response.json()) as {
        vmix?: OwnerBroadcastSnapshot["vmix"];
        message?: string;
        ok?: boolean;
        error?: string;
      };
      if (!response.ok) {
        setActionMessage(data.error ?? data.message ?? "vMix command failed.");
        return;
      }
      if (data.vmix) {
        setSnapshot((prev) => ({ ...prev, vmix: data.vmix ?? prev.vmix }));
      } else {
        await loadSnapshot(true);
      }
      setActionMessage(
        data.message ?? data.error ?? (data.ok ? `${functionName} sent.` : "vMix command failed."),
      );
    } catch {
      setActionMessage("vMix command request failed.");
    } finally {
      setActionPending(false);
    }
  }, [loadSnapshot]);

  const runSwitchFeed = useCallback(async (source: "primary" | "backup") => {
    setActionPending(true);
    setActionMessage(null);
    try {
      const response = await fetch("/api/owner/broadcast/switch-feed", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source, confirm: true }),
      });
      const data = (await response.json()) as BroadcastResponse;
      if (!response.ok) {
        setActionMessage(data.error ?? data.message ?? "Feed switch request failed.");
        return;
      }
      if (data.snapshot) applySnapshot(data.snapshot);
      setActionMessage(data.message ?? (data.ok ? "Feed switched." : "Feed switch blocked."));
    } catch {
      setActionMessage("Feed switch request failed.");
    } finally {
      setActionPending(false);
    }
  }, [applySnapshot]);

  return (
    <OwnerControlDashboard
      snapshot={snapshot}
      loading={loading}
      error={error}
      actionMessage={actionMessage}
      actionPending={actionPending}
      onRefresh={() => void runCheck()}
      onPreflight={(mode) => void runPreflight(mode)}
      onGoLive={(mode) => void runGoLive(mode)}
      onEnd={() => void runEnd()}
      onVmixCommand={(fn) => void runVmixCommand(fn)}
      onSwitchFeed={(source) => void runSwitchFeed(source)}
    />
  );
}
