"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import OwnerCameraPublisher from "@/components/owner/OwnerCameraPublisher";
import type { OwnerPublisherSession } from "@/lib/owner/contracts";

export default function OwnerCameraPageClient() {
  const sessionRequestRef = useRef<Promise<{
    status: number;
    data: { session?: OwnerPublisherSession; error?: string };
  }> | null>(null);
  const [session, setSession] = useState<OwnerPublisherSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function ensureSession() {
      try {
        if (!sessionRequestRef.current) {
          sessionRequestRef.current = (async () => {
            const response = await fetch("/api/owner/publisher/session", {
              method: "POST",
              credentials: "include",
              cache: "no-store",
            });
            const data = (await response.json().catch(() => ({}))) as {
              session?: OwnerPublisherSession;
              error?: string;
            };
            return { status: response.status, data };
          })();
        }

        const { status, data } = await sessionRequestRef.current;

        if (status === 401 || status === 403) {
          if (!cancelled) {
            setError(`Publisher session POST failed with HTTP ${status}: ${data.error ?? "Owner access denied. Sign in with an owner account."}`);
          }
          return;
        }

        if (status < 200 || status >= 300) {
          throw new Error(`Publisher session POST failed with HTTP ${status}: ${data.error ?? "Unable to create publisher session."}`);
        }

        if (!cancelled && data.session) {
          setSession(data.session);
          if (typeof window !== "undefined" && "BroadcastChannel" in window) {
            const channel = new BroadcastChannel("sir-owner-broadcast-state");
            channel.postMessage({ type: "publisher-session-updated" });
            channel.close();
          }
          window.dispatchEvent(new Event("owner-camera-session-updated"));
        }
      } catch (sessionError) {
        sessionRequestRef.current = null;
        if (!cancelled) {
          setError(
            sessionError instanceof Error ? sessionError.message : "Session failed.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void ensureSession();
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-black text-white">
        <p className="font-body text-sm text-white/60">Preparing owner camera session...</p>
      </main>
    );
  }

  if (error || !session) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-black p-6 text-white">
        <p className="font-body text-sm text-red-300">{error ?? "No publisher session."}</p>
        <Link href="/owner/control" className="font-ui text-xs uppercase tracking-[0.14em] text-brand-blue">
          Back to control room
        </Link>
      </main>
    );
  }

  return (
    <OwnerCameraPublisher
      liveChannel={session.channel}
      browserChannel={session.browserChannel}
      sessionId={session.sessionId}
    />
  );
}
