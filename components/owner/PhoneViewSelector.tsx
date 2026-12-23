"use client";

import { Smartphone } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { isPhoneView, type PhoneView } from "@/lib/live/phone-view";
import styles from "./PhoneViewSelector.module.css";

const OPTIONS: { view: PhoneView; label: string; hint: string }[] = [
  { view: "whole", label: "Whole picture", hint: "Phones show your whole webcam picture, with blur above and below." },
  { view: "fill", label: "Full screen", hint: "Phones fill top to bottom. Zoomed in, with your sides cut off." },
];

/* A 390 by 844 phone: the part of a wide picture that Full screen leaves in view. */
const PHONE_RATIO = 390 / 844;

/* Laid over the host's own wide picture while Full screen is chosen: the sides phones cut off are dimmed. */
export function PhoneCropGuide({ width, height }: { width: number; height: number }) {
  const seen = height * PHONE_RATIO;
  const side = (width - seen) / 2;
  if (!height || width <= height) return null;
  return (
    <svg className={styles.crop} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <path className={styles.cut} d={`M0 0H${side}V${height}H0ZM${width - side} 0H${width}V${height}H${width - side}Z`} />
      <path className={styles.edge} d={`M${side} 0V${height}M${width - side} 0V${height}`} />
    </svg>
  );
}

/* How viewers' phones show a wide webcam stream. Works before and during a broadcast; open pages follow within seconds. */
export default function PhoneViewSelector({ onView }: { onView?: (view: PhoneView) => void }) {
  const [view, setView] = useState<PhoneView | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [changed, setChanged] = useState(false);
  const touched = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const read = () => void fetch("/api/owner/live/phone-view", { credentials: "include", cache: "no-store" })
      .then(async (response) => {
        const body = await response.json().catch(() => ({})) as { view?: unknown };
        // A press while this was loading wins over what it read.
        if (cancelled || touched.current) return;
        if (response.ok && isPhoneView(body.view)) { setView(body.view); setError(""); }
        else setError("The saved phone view could not be loaded.");
      })
      .catch(() => { if (!cancelled && !touched.current) setError("The saved phone view could not be loaded."); });
    // It may have been changed in another tab.
    const refresh = () => { touched.current = false; read(); };
    read();
    window.addEventListener("focus", refresh);
    return () => { cancelled = true; window.removeEventListener("focus", refresh); };
  }, []);

  useEffect(() => { if (view) onView?.(view); }, [view, onView]);

  const choose = async (next: PhoneView) => {
    if (saving) return;
    const before = view;
    touched.current = true;
    setView(next);
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/owner/live/phone-view", {
        method: "PUT",
        credentials: "include",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ view: next }),
      });
      if (!response.ok) throw new Error();
      setChanged(true);
    } catch {
      setView(before);
      setError("Not saved. Phones still show the earlier choice.");
    } finally {
      setSaving(false);
    }
  };

  const hint = changed ? OPTIONS.find((option) => option.view === view)?.hint : "";
  return (
    <div className={styles.root}>
      <span className={styles.label}><Smartphone size={13} aria-hidden="true" />On viewers&rsquo; phones:</span>
      <div className={styles.options} role="group" aria-label="How phones show your stream">
        {OPTIONS.map((option) => <button key={option.view} type="button" title={option.hint} aria-pressed={view === option.view} disabled={saving} onClick={() => void choose(option.view)}>{option.label}</button>)}
      </div>
      <p className={`${styles.note} ${error ? styles.error : ""}`} role="status">{error || hint}</p>
    </div>
  );
}
