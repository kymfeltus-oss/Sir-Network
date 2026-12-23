"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { LiveParticipant } from "@/lib/live/types";

type Roster = { participants: LiveParticipant[]; joinRequestsOpen: boolean | null; error: string };

const EMPTY: Roster = { participants: [], joinRequestsOpen: null, error: "" };
const POLL_MS = 3_000;

/* The host's own list of guests: who is asking to join and who is on stage. A failed read keeps the last list. */
export function useGuestRoster(active: boolean) {
  const [roster, setRoster] = useState<Roster>(EMPTY);
  const [busyId, setBusyId] = useState("");
  const activeRef = useRef(active);
  useEffect(() => { activeRef.current = active; }, [active]);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/owner/live/guests", { credentials: "include", cache: "no-store" });
      const body = await response.json().catch(() => ({})) as { participants?: LiveParticipant[]; joinRequestsOpen?: boolean };
      if (!response.ok) throw new Error();
      setRoster((current) => ({ participants: activeRef.current ? (body.participants ?? []).filter((person) => person.role === "guest") : [], joinRequestsOpen: body.joinRequestsOpen ?? current.joinRequestsOpen, error: "" }));
    } catch {
      setRoster((current) => ({ ...current, error: "Guests could not be updated. Trying again…" }));
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      await load();
      if (!cancelled && active) timer = setTimeout(() => void poll(), POLL_MS);
    };
    void poll();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [active, load]);

  /** Returns what went wrong, or "". */
  const act = useCallback(async (id: string, action: "admit" | "remove" | "mute", muted?: boolean) => {
    setBusyId(id);
    try {
      const response = await fetch(`/api/owner/live/guests/${encodeURIComponent(id)}`, { method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, muted }) });
      const body = await response.json().catch(() => ({})) as { error?: string };
      await load();
      return response.ok ? "" : body.error || "That did not go through. Try again.";
    } catch {
      return "That did not go through. Try again.";
    } finally {
      setBusyId("");
    }
  }, [load]);

  const setOpen = useCallback(async (open: boolean) => {
    try {
      const response = await fetch("/api/owner/live/join-requests", { method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ open }) });
      if (!response.ok) return "The setting could not be saved.";
      setRoster((current) => ({ ...current, joinRequestsOpen: open }));
      return "";
    } catch {
      return "The setting could not be saved.";
    }
  }, []);

  return { ...roster, busyId, act, setOpen };
}
