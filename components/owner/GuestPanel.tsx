"use client";

import { X } from "lucide-react";
import { useState } from "react";
import { MAX_LIVE_GUESTS } from "@/lib/live/types";
import type { useGuestRoster } from "./useGuestRoster";
import styles from "./GuestPanel.module.css";

type Props = { roster: ReturnType<typeof useGuestRoster>; live: boolean; onClose: () => void };

/* The host's guests, on the camera page: the line of people asking to join, who is on stage, and whether viewers may ask. */
export default function GuestPanel({ roster, live, onClose }: Props) {
  const [message, setMessage] = useState("");
  const waiting = roster.participants.filter((person) => person.status === "requested");
  const onStage = roster.participants.filter((person) => person.status === "admitted" || person.status === "connected");
  const full = onStage.length >= MAX_LIVE_GUESTS;
  const act = async (id: string, action: "admit" | "remove" | "mute", muted?: boolean) => setMessage(await roster.act(id, action, muted));

  return (
    <section className={styles.panel} id="guest-panel" aria-label="Guests">
      <header>
        <h2>Guests</h2>
        <button className={styles.close} type="button" onClick={onClose} aria-label="Close guests"><X size={18} aria-hidden="true" /></button>
      </header>

      <label className={styles.switch}>
        <span>Let viewers ask to join</span>
        <input type="checkbox" role="switch" checked={roster.joinRequestsOpen ?? false} disabled={roster.joinRequestsOpen === null} onChange={(event) => void roster.setOpen(event.target.checked).then(setMessage)} />
      </label>

      {message || roster.error ? <p className={styles.message} role="alert">{message || roster.error}</p> : null}

      {live ? <>
        <h3>Asking to join ({waiting.length})</h3>
        {full && waiting.length ? <p className={styles.note}>All {MAX_LIVE_GUESTS} spots are taken. Remove a guest to bring someone on.</p> : null}
        {waiting.length ? <ul>{waiting.map((person) => <li key={person.id}>
          <span className={styles.name}><strong>{person.displayName}</strong>{person.handle ? <small>@{person.handle}</small> : null}</span>
          <button className={styles.accept} type="button" disabled={full || Boolean(roster.busyId)} onClick={() => void act(person.id, "admit")} aria-label={`Accept ${person.displayName}`}>Accept</button>
          <button type="button" disabled={Boolean(roster.busyId)} onClick={() => void act(person.id, "remove")} aria-label={`Decline ${person.displayName}`}>Decline</button>
        </li>)}</ul> : <p className={styles.note}>Nobody is waiting.</p>}

        <h3>On stage ({onStage.length} of {MAX_LIVE_GUESTS})</h3>
        {onStage.length ? <ul>{onStage.map((person) => <li key={person.id}>
          <span className={styles.name}><strong>{person.displayName}</strong><small>{person.status === "admitted" ? "Setting up camera…" : person.audioMuted ? "Muted" : "Live"}</small></span>
          {person.status === "connected" ? <button type="button" disabled={Boolean(roster.busyId)} onClick={() => void act(person.id, "mute", !person.audioMuted)} aria-label={`${person.audioMuted ? "Unmute" : "Mute"} ${person.displayName}`}>{person.audioMuted ? "Unmute" : "Mute"}</button> : null}
          <button type="button" disabled={Boolean(roster.busyId)} onClick={() => void act(person.id, "remove")} aria-label={`Remove ${person.displayName}`}>Remove</button>
        </li>)}</ul> : <p className={styles.note}>No guests on stage.</p>}
      </> : <p className={styles.note}>Requests show up here once you are live.</p>}
    </section>
  );
}
