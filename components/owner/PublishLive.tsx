"use client";

import { Clapperboard, Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { clock, downloadLive, megabytes, publishLive, type PublishStep } from "@/app/owner/publish/camera/liveRecording/publish";
import type { SavedLive } from "@/app/owner/publish/camera/liveRecording/store";
import TeaserMaker from "./TeaserMaker";
import styles from "./PublishLive.module.css";

const STAGES: Record<PublishStep["stage"], string> = { preparing: "Getting the video ready", uploading: "Uploading", publishing: "Adding it to your library" };
const MEMBERS: Record<number, string> = { 1: "Paid Society members", 2: "Premier and Founding Socialites", 3: "Founding Socialites" };

/** Publish one saved live: its title, who can watch, and the progress of the upload. */
export function PublishForm({ live, onPublished, onLater, laterLabel, downloaded = false }: { live: SavedLive; onPublished: (live: SavedLive) => void; onLater: () => void; laterLabel: string; downloaded?: boolean }) {
  const [title, setTitle] = useState(live.title);
  const [rank, setRank] = useState(live.minTierRank);
  const [step, setStep] = useState<PublishStep | null>(null);
  const [copying, setCopying] = useState(false);
  const [error, setError] = useState("");
  const abort = useRef<AbortController | null>(null);
  const memberRank = live.minTierRank || 1;
  const busy = step !== null;

  // Leaving during the upload stops it; the live itself stays on this device.
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);
  useEffect(() => () => abort.current?.abort(), []);

  const publish = async (saveCopy = false) => {
    if (!title.trim()) { setError("Give the live a title first."); return; }
    const controller = new AbortController();
    abort.current = controller;
    setError("");
    setStep({ stage: "preparing", percent: 0 });
    try {
      const result = await publishLive(live, { title: title.trim(), minTierRank: rank }, setStep, controller.signal, saveCopy);
      onPublished(result.live);
    } catch (cause) {
      if (!controller.signal.aborted) setError(`${cause instanceof Error ? cause.message : "The upload did not finish."} The live is still saved on this device.`);
    } finally {
      setStep(null);
    }
  };

  const copy = async () => {
    setCopying(true);
    setError("");
    try { await downloadLive(live); } catch (cause) { setError(cause instanceof Error ? cause.message : "The file could not be saved."); } finally { setCopying(false); }
  };

  return <div className={styles.form}>
    <label className={styles.field}><span>Title</span><input value={title} maxLength={160} disabled={busy} onChange={(event) => setTitle(event.target.value)} /></label>
    <fieldset className={styles.audience} disabled={busy}>
      <legend>Who can watch</legend>
      <label><input type="radio" name={`audience-${live.id}`} checked={rank === 0} onChange={() => setRank(0)} />Everyone</label>
      <label><input type="radio" name={`audience-${live.id}`} checked={rank > 0} onChange={() => setRank(memberRank)} />{MEMBERS[memberRank]}</label>
    </fieldset>
    {live.minTierRank > 0 && rank === 0 ? <p className={styles.warning}>This live was for members only. Publishing it to everyone makes it free to watch.</p> : null}
    {step ? <div role="status">
      <p>{STAGES[step.stage]}{step.stage === "publishing" ? "…" : `: ${step.percent}%`}</p>
      <progress className={styles.progress} max={100} value={step.percent} aria-label={STAGES[step.stage]} />
      <p className={styles.note}>Keep this page open until it finishes.</p>
    </div> : null}
    {error ? <p className={styles.error} role="alert">{error}</p> : null}
    <div className={styles.actions}>
      <button className={styles.primary} type="button" disabled={busy || copying} onClick={() => void publish()}>{busy ? "Publishing…" : "Publish"}</button>
      {busy || downloaded ? null : <button className={styles.primary} type="button" disabled={copying} onClick={() => void publish(true)}>Publish and save a copy</button>}
      {busy
        ? <button className={styles.secondary} type="button" onClick={() => abort.current?.abort()}>Stop upload</button>
        : <button className={styles.secondary} type="button" onClick={onLater}>{laterLabel}</button>}
      <button className={styles.secondary} type="button" disabled={busy || copying} onClick={() => void copy()}><Download size={16} aria-hidden="true" />{copying ? "Preparing…" : downloaded ? "Download again" : "Save a copy"}</button>
    </div>
  </div>;
}

/** Opens on the camera page as soon as a live ends: downloads it, and asks whether to publish it. */
export default function PublishLiveDialog({ live, onClose }: { live: SavedLive; onClose: () => void }) {
  const [published, setPublished] = useState(false);
  const [picture, setPicture] = useState("");
  const [download, setDownload] = useState<"preparing" | "done" | "failed">("preparing");
  const [teaserOpen, setTeaserOpen] = useState(false);
  const downloadStarted = useRef(false);
  useEffect(() => {
    if (downloadStarted.current) return;
    downloadStarted.current = true;
    downloadLive(live).then(() => setDownload("done"), () => setDownload("failed"));
  }, [live]);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const element = dialog.current; element?.showModal(); return () => element?.close(); }, []);
  useEffect(() => {
    if (!live.thumbnail) return;
    // A data address: the site's security policy does not show images from blob addresses.
    const reader = new FileReader();
    reader.onload = () => setPicture(String(reader.result));
    reader.readAsDataURL(live.thumbnail);
    return () => reader.abort();
  }, [live.thumbnail]);

  // Escape would drop the question, and an upload with it, by accident.
  return <dialog className={styles.dialog} ref={dialog} aria-labelledby="publish-live-title" onCancel={(event) => event.preventDefault()}>
    {published ? <>
      <h2 id="publish-live-title">Your live is in the video library</h2>
      <p>People can watch it on the Live Hub now. To edit or remove it, open Live Hub in the admin hub.</p>
      <div className={styles.actions}><button className={styles.primary} type="button" onClick={onClose}>Done</button></div>
    </> : <>
      <h2 id="publish-live-title">Publish this live to your video library?</h2>
      <div className={styles.summary}>
        {picture ? <img src={picture} alt="" /> : null}
        <p>{clock(live.durationMs)}, {megabytes(live.bytes)}. If you choose not now, you can publish it later from Live Hub in the admin hub, on this same device and browser.</p>
      </div>
      <p className={styles.download} role="status">{download === "preparing" ? "Getting your download ready…" : download === "done" ? "Your copy is going to your Downloads folder. If your browser asks, choose Allow." : "The automatic download did not work. Use Download again below."}</p>
      <PublishForm live={live} downloaded laterLabel="Not now" onLater={onClose} onPublished={() => setPublished(true)} />
    </>}
    <div className={styles.teaserEntry}>
      {teaserOpen ? <TeaserMaker live={live} onClose={() => setTeaserOpen(false)} /> : <>
        {/* One heavy job at a time: phones struggle to prepare the download and a teaser together. */}
        <button className={styles.secondary} type="button" disabled={download === "preparing"} onClick={() => setTeaserOpen(true)}><Clapperboard size={16} aria-hidden="true" />Create a social teaser</button>
        <p>{download === "preparing" ? "Ready as soon as your download is." : "A short vertical clip for Reels, TikTok, Facebook and Shorts."}</p>
      </>}
    </div>
  </dialog>;
}
