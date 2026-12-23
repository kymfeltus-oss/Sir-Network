import type { ReactNode } from "react";
import styles from "./GuestStage.module.css";

export type StageGuest = { id: string; label: string; connected: boolean; player: ReactNode };

/* The host's video and the guests next to it. With no guest it adds nothing to the page, but the host's player stays in the
   same place in the tree, so guests coming and going never restart it. LiveRoom.module.css lays the tiles out from
   data-guests. */
export default function GuestStage({ host, guests, className = "" }: { host: ReactNode; guests: StageGuest[]; className?: string }) {
  const shared = guests.length > 0;
  return (
    <section className={shared ? `${styles.stage} ${className}` : styles.alone} data-guests={guests.length} aria-label={shared ? "Host and guests live stage" : "Host live stage"}>
      <div className={shared ? styles.tile : styles.alone}>
        <div className={shared ? styles.media : styles.alone}>{host}</div>
        {shared ? <span className={styles.label}>Host</span> : null}
      </div>
      {guests.map((guest) => (
        <div className={styles.tile} key={guest.id}>
          <div className={styles.media}>{guest.player}</div>
          <span className={styles.label}>{guest.label}{guest.connected ? "" : " · joining"}</span>
        </div>
      ))}
    </section>
  );
}
