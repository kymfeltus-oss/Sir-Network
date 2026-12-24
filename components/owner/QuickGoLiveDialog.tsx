"use client";

import { useEffect, useRef } from "react";
import GoLiveConfirm from "./GoLiveConfirm";
import styles from "./QuickGoLiveDialog.module.css";

/** The Go Live question over the camera page. A modal dialog, so it takes no room in the page's own layout. */
export default function QuickGoLiveDialog({ onConfirm, onCancel }: { onConfirm: () => void; onCancel: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const element = dialog.current; element?.showModal(); return () => element?.close(); }, []);
  return (
    <dialog className={styles.dialog} ref={dialog} aria-labelledby="go-live-question" onCancel={(event) => { event.preventDefault(); onCancel(); }}>
      <GoLiveConfirm camera onConfirm={onConfirm} onCancel={onCancel} />
    </dialog>
  );
}
