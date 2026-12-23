"use client";

import { type CSSProperties, type PointerEvent, type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import GraphicsRenderer from "@/components/graphics/GraphicsRenderer";
import type { GraphicsRenderModel, OwnerGraphicsTheme } from "@/lib/owner/graphics-data-plane";
import styles from "./StagePreview.module.css";

export type StageShape = "wide" | "tall";

/* The windows viewers have: a computer, with the picture at the size the live room gives it there, and a phone. */
const WINDOWS = {
  wide: { width: 1440, height: 900, stage: [832, 468] },
  tall: { width: 390, height: 693, stage: [390, 693] },
} as const;

/** A window of its own inside the page. Graphics choose their phone or computer layout from the window they are in, so
    this is the only way to show both honestly whatever screen the studio is open on. */
function ViewerWindow({ shape, children }: { shape: StageShape; children: ReactNode }) {
  const { width, height, stage } = WINDOWS[shape];
  const boxRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const [body, setBody] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const observer = new ResizeObserver(() => setScale(box.clientWidth / stage[0]));
    observer.observe(box);
    return () => observer.disconnect();
  }, [stage]);
  const prepare = useCallback(async (frame: HTMLIFrameElement) => {
    const inner = frame.contentDocument;
    if (!inner) return;
    inner.documentElement.className = document.documentElement.className;
    const loads = Array.from(document.querySelectorAll('link[rel="stylesheet"], style')).map((sheet) => {
      const copy = inner.importNode(sheet, true) as HTMLElement;
      const loaded = copy.tagName === "LINK" ? new Promise((resolve) => { copy.onload = resolve; copy.onerror = resolve; }) : null;
      inner.head.append(copy);
      return loaded;
    });
    await Promise.all(loads);
    inner.body.style.cssText = "margin:0;overflow:hidden;background:#09090b";
    setBody(inner.body);
  }, []);
  return (
    <div ref={boxRef} className={styles.window} data-shape={shape}>
      {/* Only once measured, in the browser: a frame in the server's own HTML can finish loading before React is listening. */}
      {scale ? <iframe title="Live stage preview" tabIndex={-1} srcDoc="<!doctype html><html><head></head><body></body></html>" onLoad={(event) => void prepare(event.currentTarget)} style={{ width, height, transform: `scale(${scale})` }} /> : null}
      {body ? createPortal(children, body) : null}
    </div>
  );
}

/** Stand-in for the camera, so a graphic is judged against a person and not an empty box. */
function Host() {
  return <svg className={styles.host} viewBox="0 0 400 400" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
    <path d="M42 400c4-86 40-122 104-140l22-14h64l22 14c64 18 100 54 104 140z" fill="#1d1a17" />
    <path d="M168 246l32 48 32-48-8-36h-48z" fill="#7a4f35" />
    <path d="M168 246l32 48-22 40-34-76zM232 246l-32 48 22 40 34-76z" fill="#2c2722" />
    <ellipse cx="200" cy="150" rx="58" ry="74" fill="#8d5d40" />
    <path d="M140 146c-6-60 22-88 60-88s66 28 60 88c-8-30-22-44-60-44s-52 14-60 44z" fill="#15100d" />
    <path d="M150 182c8 40 28 52 50 52s42-12 50-52c-10 16-24 20-50 20s-40-4-50-20z" fill="#15100d" />
  </svg>;
}

type Drag = { onPointerDown: (event: PointerEvent<HTMLDivElement>) => void; onPointerMove: (event: PointerEvent<HTMLDivElement>) => void; onPointerUp: (event: PointerEvent<HTMLDivElement>) => void };

export default function StagePreview({ graphic, theme, shape, guides, surfaceRef, drag, onCovering }: { graphic: GraphicsRenderModel; theme: OwnerGraphicsTheme; shape: StageShape; guides: boolean; surfaceRef: RefObject<HTMLDivElement | null>; drag: Drag; onCovering: (covering: boolean) => void }) {
  const [width, height] = WINDOWS[shape].stage;
  const faceRef = useRef<HTMLDivElement>(null);

  // Measured, not assumed: a long headline or a hand-set position can still reach the face.
  useEffect(() => {
    const measure = () => {
      const face = faceRef.current?.getBoundingClientRect();
      const card = surfaceRef.current?.querySelector("[data-graphic-id]")?.getBoundingClientRect();
      if (!face || !card) return;
      const full = graphic.positionAnchor === "FULLSCREEN";
      onCovering(!full && card.left < face.right && card.right > face.left && card.top < face.bottom && card.bottom > face.top);
    };
    const timer = window.setTimeout(measure, 650);
    return () => window.clearTimeout(timer);
  });

  return (
    <ViewerWindow key={shape} shape={shape}>
      <div ref={surfaceRef} className={styles.stage} data-shape={shape} style={{ width, height } as CSSProperties}>
        <div className={styles.studio} aria-hidden="true" />
        <Host />
        <GraphicsRenderer graphics={[graphic]} theme={theme} phoneCompact interactive={shape === "wide"} showInactive onGraphicPointerDown={drag.onPointerDown} onGraphicPointerMove={drag.onPointerMove} onGraphicPointerUp={drag.onPointerUp} onGraphicPointerCancel={drag.onPointerUp} />
        <div className={styles.top} aria-hidden="true"><i>S</i><b>SIR. NETWORK</b><em>Live now</em></div>
        {shape === "tall" ? <div className={styles.chat} aria-hidden="true"><p><b>Maya</b> This is so good</p><p><b>Andre</b> Hello from Atlanta</p><p><b>Keisha</b> Say that again!</p><span>Type a message…</span></div> : null}
        <div ref={faceRef} className={styles.face} data-shown={guides} aria-hidden="true"><small>Keep clear: faces</small></div>
        {guides ? <div className={styles.safe} aria-hidden="true"><small>Safe edge</small></div> : null}
        {guides && shape === "tall" ? <div className={styles.chatZone} aria-hidden="true"><small>Live chat</small></div> : null}
      </div>
    </ViewerWindow>
  );
}
