"use client";

import { useCallback, useEffect, useState } from "react";
import { clock, downloadLive, megabytes } from "@/app/owner/publish/camera/liveRecording/publish";
import { deleteLive, listLives, type SavedLive } from "@/app/owner/publish/camera/liveRecording/store";
import { PublishForm } from "./PublishLive";
import TeaserMaker from "./TeaserMaker";
import styles from "./PublishLive.module.css";

/* Lives kept on this device, in the admin hub: publish one later, save a copy, or free the space. Hidden when there are none. */
export default function SavedLives({ onPublished }: { onPublished: () => void }) {
  const [lives, setLives] = useState<SavedLive[]>([]);
  const [openId, setOpenId] = useState("");
  const [teaserId, setTeaserId] = useState("");
  const [confirmId, setConfirmId] = useState("");
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(async () => { try { setLives(await listLives()); } catch { /* No storage in this browser: nothing is saved here. */ } }, []);
  useEffect(() => { void load(); }, [load]);

  const act = async (live: SavedLive, work: () => Promise<unknown>, failure: string) => {
    setBusyId(live.id);
    setError("");
    try { await work(); } catch { setError(failure); }
    setBusyId("");
    setConfirmId("");
    await load();
  };

  if (!lives.length) return null;
  return <section className={styles.saved} aria-labelledby="saved-lives-title">
    <h2 id="saved-lives-title">Lives saved on this device</h2>
    <p>Every live from this device&apos;s camera page is kept here, in this browser only, until you delete it.</p>
    {error ? <p role="alert">{error}</p> : null}
    <ul>{lives.map((live) => <li key={live.id}>
      <div className={styles.row}>
        <span><strong>{live.title}</strong><small>{new Date(live.startedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} · {clock(live.durationMs)} · {megabytes(live.bytes)}{live.publishedAt ? " · Published" : ""}</small></span>
        {confirmId === live.id ? <>
          <button className={styles.primary} type="button" disabled={Boolean(busyId)} onClick={() => void act(live, () => deleteLive(live.id), "It could not be deleted. Try again.")}>{live.publishedAt ? "Delete this copy" : "Delete for good"}</button>
          <button className={styles.secondary} type="button" onClick={() => setConfirmId("")}>Keep</button>
        </> : openId === live.id ? null : <>
          {live.publishedAt ? null : <button className={styles.primary} type="button" disabled={Boolean(busyId || openId)} onClick={() => setOpenId(live.id)}>Publish</button>}
          <button className={styles.secondary} type="button" disabled={Boolean(busyId)} onClick={() => void act(live, () => downloadLive(live), "The file could not be saved.")}>{busyId === live.id ? "Preparing…" : "Save a copy"}</button>
          {teaserId === live.id ? null : <button className={styles.secondary} type="button" disabled={Boolean(busyId || teaserId)} onClick={() => setTeaserId(live.id)}>Create a social teaser</button>}
          <button className={styles.secondary} type="button" disabled={Boolean(busyId) || teaserId === live.id} onClick={() => setConfirmId(live.id)}>Delete</button>
        </>}
      </div>
      {openId === live.id ? <PublishForm live={live} laterLabel="Cancel" onLater={() => setOpenId("")} onPublished={() => { setOpenId(""); void load(); onPublished(); }} /> : null}
      {teaserId === live.id ? <TeaserMaker live={live} onClose={() => setTeaserId("")} /> : null}
    </li>)}</ul>
  </section>;
}
