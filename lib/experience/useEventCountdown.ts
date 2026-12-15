"use client";
import { useEffect, useState } from "react";
import { computeCountdown, type CountdownParts } from "@/lib/live/event-lobby";
export function useEventCountdown(target: string, initial?: CountdownParts) { const [countdown, setCountdown] = useState(() => initial ?? computeCountdown(target)); useEffect(() => { const update = () => setCountdown(computeCountdown(target)); update(); const id = window.setInterval(update, 1_000); return () => window.clearInterval(id); }, [target]); return countdown; }
