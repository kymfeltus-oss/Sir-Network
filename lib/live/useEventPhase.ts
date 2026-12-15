"use client";
import { useEffect, useState } from "react";
import { computeEventCountdownPhase, type EventCountdownPhase } from "@/lib/live/countdown-config";
export function useEventPhase(start: string, end: string): EventCountdownPhase { const [phase, setPhase] = useState(() => computeEventCountdownPhase(start, end)); useEffect(() => { const update = () => setPhase(computeEventCountdownPhase(start, end)); update(); const id = window.setInterval(update, 1_000); return () => window.clearInterval(id); }, [start, end]); return phase; }
