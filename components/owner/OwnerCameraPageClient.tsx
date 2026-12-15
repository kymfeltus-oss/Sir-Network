"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import Link from "next/link";
import OwnerCameraPublisher from "@/components/owner/OwnerCameraPublisher";
import OwnerProductionSideMenu from "@/components/owner/OwnerProductionSideMenu";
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
            setError("Owner access denied. Sign in with an ADMIN_EMAILS account.");
          }
          return;
        }

        if (status < 200 || status >= 300) {
          throw new Error(data.error ?? "Unable to create publisher session.");
        }

        if (!cancelled && data.session) setSession(data.session);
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

  const shell = (content: ReactNode) => (
    <main className="min-h-dvh overflow-x-hidden bg-black text-white">
      <div className="mx-auto grid min-h-dvh w-full max-w-[112rem] gap-3 p-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] xl:grid-cols-[12rem_minmax(0,1fr)] [&_a]:min-h-11 [&_button]:min-h-11">
        <OwnerProductionSideMenu active="camera" />
        <div className="flex min-w-0 flex-col">{content}</div>
      </div>
    </main>
  );

  if (loading) {
    return shell(<div className="flex min-h-[50dvh] items-center justify-center"><p className="font-body text-sm text-white/60">Preparing owner camera session...</p></div>);
  }

  if (error || !session) {
    return shell(
      <div className="flex min-h-[50dvh] flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="font-body text-sm text-red-300">{error ?? "No publisher session."}</p>
        <Link href="/owner/control" className="font-ui text-xs uppercase tracking-[0.14em] text-brand-blue">
          Back to control room
        </Link>
      </div>,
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
