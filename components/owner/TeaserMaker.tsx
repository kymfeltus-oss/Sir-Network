"use client";

import { Download, Share2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { TEASER_MS, lastStart, suggestedStart } from "@/app/owner/publish/camera/liveRecording/moments";
import { clock, saveFile } from "@/app/owner/publish/camera/liveRecording/publish";
import type { SavedLive } from "@/app/owner/publish/camera/liveRecording/store";
import { TeaserError, makeTeaser, openPreview, type TeaserPreview } from "@/app/owner/publish/camera/liveRecording/teaser";
import styles from "./PublishLive.module.css";

/** Makes a short vertical video of a saved live for Reels, TikTok and Shorts: pick where it starts, make it, share it. */
export default function TeaserMaker({ live, onClose }: { live: SavedLive; onClose: () => void }) {
  const latest = lastStart(live.durationMs);
  const [start, setStart] = useState(() => suggestedStart(live));
  const [percent, setPercent] = useState<number | null>(null);
  const [teaser, setTeaser] = useState<{ file: File; url: string; cover: string; canShare: boolean } | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [preview, setPreview] = useState<TeaserPreview | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const abort = useRef<AbortController | null>(null);
  const busy = percent !== null;
  const picking = !teaser && !busy;

  useEffect(() => {
    let closed = false;
    let opened: TeaserPreview | null = null;
    openPreview(live).then((result) => {
      if (closed) { result.close(); return; }
      opened = result;
      setPreview(result);
    }, () => { if (!closed) setPreviewFailed(true); });
    return () => { closed = true; opened?.close(); setPreview(null); };
  }, [live]);

  useEffect(() => {
    if (!preview || !picking) return;
    // The slider moves faster than pictures can be found.
    const timer = window.setTimeout(() => { if (canvas.current) preview.draw(canvas.current, start).catch(() => undefined); }, 150);
    return () => window.clearTimeout(timer);
  }, [preview, picking, start]);

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => () => { if (teaser) URL.revokeObjectURL(teaser.url); }, [teaser]);
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  const make = async () => {
    const controller = new AbortController();
    abort.current = controller;
    setError("");
    setNote("");
    setPercent(0);
    // Phones show a black box before the first play. A data address, because the security policy blocks blob pictures.
    const cover = preview && canvas.current ? canvas.current.toDataURL("image/jpeg", 0.85) : "";
    try {
      const file = await makeTeaser(live, start, setPercent, controller.signal);
      setTeaser({ file, url: URL.createObjectURL(file), cover, canShare: Boolean(navigator.canShare?.({ files: [file] })) });
    } catch (cause) {
      if (controller.signal.aborted) return;
      console.warn("The teaser could not be made:", cause);
      setError(cause instanceof TeaserError ? cause.message : "The teaser could not be made. The live is still saved on this device. Try again.");
    } finally {
      setPercent(null);
    }
  };

  const download = () => { if (teaser) saveFile(teaser.file, teaser.file.name); };
  const share = async () => {
    if (!teaser) return;
    setNote("");
    try {
      await navigator.share({ files: [teaser.file], title: live.title, text: "Watch on SIR. NETWORK" });
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      download();
      setNote("Sharing did not work here, so the teaser is going to your downloads. You can post it from there.");
    }
  };

  const length = clock(Math.min(TEASER_MS, live.durationMs));
  return <section className={`${styles.form} ${styles.teaser}`} aria-label="Social teaser">
    <h3>Social teaser</h3>
    {live.minTierRank > 0 ? <p className={styles.warning}>This live was for members only. Anyone who sees the teaser can watch this part for free.</p> : null}
    {teaser ? <>
      <video className={styles.vertical} src={teaser.url} poster={teaser.cover || undefined} controls playsInline preload="metadata" aria-label="Your teaser" />
      <div className={styles.actions}>
        {teaser.canShare ? <button className={styles.primary} type="button" onClick={() => void share()}><Share2 size={16} aria-hidden="true" />Share teaser</button> : null}
        <button className={teaser.canShare ? styles.secondary : styles.primary} type="button" onClick={download}><Download size={16} aria-hidden="true" />Download teaser</button>
        <button className={styles.secondary} type="button" onClick={() => { setTeaser(null); setNote(""); }}>Change the start</button>
        <button className={styles.secondary} type="button" onClick={onClose}>Close teaser</button>
      </div>
      {teaser.canShare ? null : <p className={styles.note}>This browser cannot share videos. Download the teaser and post it from there.</p>}
    </> : <>
      {previewFailed ? null : <canvas className={styles.vertical} ref={canvas} width={360} height={640} role="img" aria-label={`Teaser picture at ${clock(start)}`} />}
      {latest > 0 ? <label className={styles.field}>
        <span>Starts at {clock(start)}</span>
        <input type="range" min={0} max={latest} step={1000} value={start} disabled={busy} aria-valuetext={clock(start)} onChange={(event) => setStart(Number(event.target.value))} />
      </label> : null}
      <p className={styles.note}>{latest > 0 && live.peakMs != null ? "We picked a start just before your busiest moment. " : ""}A vertical {length} video for Reels, TikTok, Facebook and Shorts.</p>
      {busy ? <div role="status">
        <p>Making your teaser: {percent}%</p>
        <progress className={styles.progress} max={100} value={percent} aria-label="Making your teaser" />
        <p className={styles.note}>Keep this page open until it finishes.</p>
      </div> : null}
      <div className={styles.actions}>
        {busy
          ? <button className={styles.secondary} type="button" onClick={() => abort.current?.abort()}>Cancel teaser</button>
          : <><button className={styles.primary} type="button" onClick={() => void make()}>Make teaser</button><button className={styles.secondary} type="button" onClick={onClose}>Close teaser</button></>}
      </div>
    </>}
    {note ? <p className={styles.note} role="status">{note}</p> : null}
    {error ? <p className={styles.error} role="alert">{error}</p> : null}
  </section>;
}
