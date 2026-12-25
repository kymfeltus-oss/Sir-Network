"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import OwnerCameraPublisher from "@/components/owner/OwnerCameraPublisher";
import type { OwnerPublisherSession } from "@/lib/owner/contracts";

/** Longer than the server's own limit, so a request that never comes back does not leave the page waiting for good. */
const SESSION_REQUEST_TIMEOUT_MS = 12_000;

async function requestSession(): Promise<OwnerPublisherSession> {
  const response = await fetch("/api/owner/publisher/session", {
    method: "POST",
    credentials: "include",
    cache: "no-store",
    signal: AbortSignal.timeout(SESSION_REQUEST_TIMEOUT_MS),
  });
  const data = (await response.json().catch(() => ({}))) as { session?: OwnerPublisherSession; error?: string };
  if (response.status === 401 || response.status === 403) {
    throw new Error(`Publisher session POST failed with HTTP ${response.status}: ${data.error ?? "Owner access denied. Sign in with an owner account."}`);
  }
  if (!response.ok || !data.session) {
    throw new Error(`Publisher session POST failed with HTTP ${response.status}: ${data.error ?? "Unable to create publisher session."}`);
  }
  return data.session;
}

function announceSession() {
  if ("BroadcastChannel" in window) {
    const channel = new BroadcastChannel("sir-owner-broadcast-state");
    channel.postMessage({ type: "publisher-session-updated" });
    channel.close();
  }
  window.dispatchEvent(new Event("owner-camera-session-updated"));
}

export default function OwnerCameraPageClient() {
  const sessionRequestRef = useRef<Promise<OwnerPublisherSession> | null>(null);
  const [session, setSession] = useState<OwnerPublisherSession | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    sessionRequestRef.current ??= requestSession();
    sessionRequestRef.current.then((created) => {
      if (cancelled) return;
      setSession(created);
      announceSession();
    }, (sessionError: unknown) => {
      sessionRequestRef.current = null;
      if (!cancelled) setError(sessionError instanceof Error ? sessionError.message : "Session failed.");
    });
    return () => { cancelled = true; };
  }, []);

  /** A camera session ends for good with the broadcast. The page stays, with its recordings, and gets a new one. */
  const renewSession = useCallback(async () => {
    setSession(await requestSession());
    announceSession();
  }, []);

  if (error) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-black p-6 text-white">
        <p className="font-body text-sm text-red-300">{error}</p>
        <Link href="/owner/control" className="font-ui text-xs uppercase tracking-[0.14em] text-citron">
          Back to control room
        </Link>
      </main>
    );
  }

  if (!session) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-black text-white">
        <p className="font-body text-sm text-white/60">Preparing owner camera session...</p>
      </main>
    );
  }

  return (
    <OwnerCameraPublisher
      liveChannel={session.channel}
      browserChannel={session.browserChannel}
      sessionId={session.sessionId}
      onRenewSession={renewSession}
    />
  );
}
