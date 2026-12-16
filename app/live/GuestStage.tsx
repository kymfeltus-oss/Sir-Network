"use client";

import type { ReactNode } from "react";
import styles from "./GuestStage.module.css";

export type GuestStageProps = {
  host?: ReactNode;
  guest?: ReactNode;
  guestStatus?: "admitted" | "connected" | "left" | "removed" | "declined";
  hostLabel?: string;
  guestLabel?: string;
  className?: string;
};

/**
 * The shared host/guest stage. LiveRoom owns the real media elements; this component owns
 * the responsive layout so an admitted guest can be added or removed without replacing the host stage.
 */
export default function GuestStage({
  host,
  guest,
  guestStatus,
  hostLabel = "Host",
  guestLabel = "Guest",
  className = "",
}: GuestStageProps) {
  const hasGuest = Boolean(guest) && guestStatus !== "left" && guestStatus !== "removed" && guestStatus !== "declined";

  return (
    <section className={`${styles.stage} ${hasGuest ? styles.withGuest : ""} ${className}`} aria-label={hasGuest ? "Host and guest live stage" : "Host live stage"}>
      <div className={styles.tile}>
        <div className={styles.media}>{host ?? <div className={styles.empty}>Host camera</div>}</div>
        <span className={styles.label}>{hostLabel}</span>
      </div>
      {hasGuest ? (
        <div className={styles.tile}>
          <div className={styles.media}>{guest}</div>
          <span className={styles.label}>{guestLabel}{guestStatus === "admitted" ? " · ready" : ""}</span>
        </div>
      ) : null}
    </section>
  );
}
