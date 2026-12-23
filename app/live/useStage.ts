"use client";

import { useEffect, useState } from "react";

export type StagePerson = { id: string; displayName: string; mediaChannel: string };
type Stage = { hostChannel: string | null; guests: StagePerson[] };

const EMPTY_STAGE: Stage = { hostChannel: null, guests: [] };
const POLL_MS = 4_000;

async function readJson(url: string) {
  const response = await fetch(url, { cache: "no-store", credentials: "include" });
  if (!response.ok) throw new Error(`Stage read failed (${response.status}).`);
  return await response.json() as Record<string, unknown>;
}

function stageGuests(body: Record<string, unknown>): StagePerson[] {
  const participants = Array.isArray(body.participants) ? body.participants as Record<string, unknown>[] : [];
  return participants
    .filter((person) => person.role === "guest" && person.status === "connected" && person.mediaChannel)
    .map((person) => ({ id: String(person.id), displayName: String(person.displayName || "Guest"), mediaChannel: String(person.mediaChannel) }));
}

/* Who is on stage right now, for a guest who is on it: the host's camera channel and the guests. A failed read keeps the last answer, so a conversation is not cut by one miss. */
export function useStage(active: boolean): Stage {
  const [stage, setStage] = useState<Stage>(EMPTY_STAGE);
  useEffect(() => {
    if (!active) { setStage(EMPTY_STAGE); return; }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      const [session, host] = await Promise.allSettled([
        readJson("/api/live/session"),
        readJson("/api/stream/direct-camera"),
      ]);
      if (cancelled) return;
      setStage((current) => ({
        guests: session.status === "fulfilled" ? stageGuests(session.value) : current.guests,
        hostChannel: host.status === "fulfilled" ? (typeof host.value.channel === "string" ? host.value.channel : null) : current.hostChannel,
      }));
      timer = setTimeout(() => void poll(), POLL_MS);
    };
    void poll();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [active]);
  return stage;
}
