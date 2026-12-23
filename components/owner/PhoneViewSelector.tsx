"use client";

import { Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { isPhoneView, type PhoneView } from "@/lib/live/phone-view";
import styles from "./PhoneViewSelector.module.css";

const OPTIONS: { view: PhoneView; label: string; hint: string }[] = [
  { view: "whole", label: "Whole picture", hint: "Phones show your whole webcam picture, with blur above and below." },
  { view: "fill", label: "Full screen", hint: "Phones fill top to bottom. Zoomed in, with your sides cut off." },
];

/* How viewers' phones show a wide webcam stream. Works before and during a broadcast; open pages follow within seconds. */
export default function PhoneViewSelector() {
  const [view, setView] = useState<PhoneView | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [changed, setChanged] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/owner/live/phone-view", { credentials: "include", cache: "no-store" })
      .then(async (response) => {
        const body = await response.json().catch(() => ({})) as { view?: unknown };
        if (cancelled) return;
        if (response.ok && isPhoneView(body.view)) setView(body.view);
        else setError("The saved phone view could not be loaded.");
      })
      .catch(() => { if (!cancelled) setError("The saved phone view could not be loaded."); });
    return () => { cancelled = true; };
  }, []);

  const choose = async (next: PhoneView) => {
    if (saving || next === view) return;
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
      setView(next);
      setChanged(true);
    } catch {
      setError("Not saved. Phones still show the earlier choice.");
    } finally {
      setSaving(false);
    }
  };

  const hint = changed ? OPTIONS.find((option) => option.view === view)?.hint : "";
  return (
    <div className={styles.root}>
      <div className={styles.options} role="group" aria-label="How phones show your stream">
        <span className={styles.label}><Smartphone size={14} aria-hidden="true" />Phones</span>
        {OPTIONS.map((option) => <button key={option.view} type="button" title={option.hint} aria-pressed={view === option.view} disabled={saving} onClick={() => void choose(option.view)}>{option.label}</button>)}
      </div>
      <p className={`${styles.note} ${error ? styles.error : ""}`} role="status">{error || hint}</p>
    </div>
  );
}
