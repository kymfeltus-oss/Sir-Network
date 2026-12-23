"use client";

import DirectCameraViewer from "./players/DirectCameraViewer";
import styles from "./StageTile.module.css";

/* Another person on stage, seen and heard by someone who is on it too. It starts with sound: everyone here has already
   pressed a camera button, which is what lets the browser play it. If the browser still refuses, the unmute pill shows. */
export default function StageTile({ label, channel, className = "" }: { label: string; channel: string; className?: string }) {
  return (
    <div className={`${styles.tile} ${className}`} role="group" aria-label={label}>
      <DirectCameraViewer channel={channel} soundOn framed={false} immersive />
      <span className={styles.label}>{label}</span>
    </div>
  );
}
