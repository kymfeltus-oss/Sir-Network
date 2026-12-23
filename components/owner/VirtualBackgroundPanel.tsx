"use client";

import { useRef } from "react";
import { X } from "lucide-react";
import {
  DEFAULT_FRAME_SIZE,
  DEFAULT_GUIDE_OFFSET,
  DEFAULT_GUIDE_SCALE,
  isFramed,
  MAX_FRAME_SIZE,
  MAX_GUIDE_OFFSET,
  MAX_GUIDE_SCALE,
  MAX_OFFSET,
  MAX_ZOOM,
  MIN_FRAME_SIZE,
  MIN_GUIDE_SCALE,
  MIN_ZOOM,
  usesPicture,
  type VirtualBackgroundLayout,
  type VirtualBackgroundMode,
  type VirtualBackgroundSettings,
} from "@/app/owner/publish/camera/virtualBackground/settings";
import type { VirtualBackgroundState } from "@/app/owner/publish/camera/virtualBackground/useVirtualBackground";
import styles from "./VirtualBackground.module.css";
import PhoneViewSelector from "./PhoneViewSelector";
import SocietyLiveGateSelector from "./SocietyLiveGateSelector";

const MODES: Array<{ mode: VirtualBackgroundMode; name: string; detail: string }> = [
  { mode: "off", name: "Off", detail: "Raw camera" },
  { mode: "blur", name: "Studio Blur", detail: "Your room, out of focus" },
  { mode: "studio", name: "SIR. Sunday Night Live Studio", detail: "Show sign, window and skyline" },
  { mode: "network", name: "SIR. Network Studio", detail: "Pink and lime wall lights" },
  { mode: "society", name: "SIR. Society Founder Lounge", detail: "For lives with Society members" },
  { mode: "custom", name: "Custom Image", detail: "Your own picture" },
];

const LAYOUTS: Array<{ layout: VirtualBackgroundLayout; name: string; detail: string }> = [
  { layout: "cutout", name: "Cut out", detail: "You, without your room" },
  { layout: "framed", name: "Framed", detail: "Your whole camera in a window" },
];

export function backgroundName(settings: VirtualBackgroundSettings) {
  const name = MODES.find((entry) => entry.mode === settings.mode)?.name ?? "Off";
  return isFramed(settings) ? `${name}, framed` : name;
}

type Props = {
  id: string;
  settings: VirtualBackgroundSettings;
  state: VirtualBackgroundState;
  notice: string | null;
  hasCustomImage: boolean;
  onAir: boolean;
  onChange: (changes: Partial<VirtualBackgroundSettings>) => void;
  onChooseImage: (file: File) => Promise<void>;
  onCenter: () => void;
  onRetry: () => void;
  showAudience?: boolean;
  /** Floats over the camera with a close button; without it the controls sit in the page. */
  onClose?: () => void;
};

const percent = (value: number) => `${value > 0 ? "+" : ""}${Math.round(value * 100)}%`;

export default function VirtualBackgroundPanel({ id, settings, state, notice, hasCustomImage, onAir, onChange, onChooseImage, onCenter, onRetry, showAudience = true, onClose }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const hasPicture = usesPicture(settings.mode);
  const framed = isFramed(settings);
  const aligned = settings.offsetX === 0 && settings.offsetY === 0 && settings.zoom === 1
    && (framed ? settings.frameSize === DEFAULT_FRAME_SIZE : settings.personX === 0.5);
  const guideAligned = settings.guideOffset === DEFAULT_GUIDE_OFFSET && settings.guideScale === DEFAULT_GUIDE_SCALE;

  return (
    <section id={id} className={`${styles.controls} ${onClose ? styles.panel : styles.inline}`} aria-label="Virtual background">
      <header className={styles.panelHeader}>
        <h2>Virtual Background</h2>
        {onClose ? <button type="button" className={styles.close} onClick={onClose} aria-label="Close virtual background"><X size={16} aria-hidden="true" /></button> : null}
      </header>

      <div className={styles.modes} role="group" aria-label="Background">
        {MODES.map(({ mode, name, detail }) => (
          <button
            key={mode}
            type="button"
            className={styles.mode}
            aria-pressed={settings.mode === mode}
            onClick={() => {
              if (mode === "custom" && !hasCustomImage) fileRef.current?.click();
              else onChange({ mode });
            }}
          >
            <strong>{name}</strong>
            <span>{mode === "custom" && !hasCustomImage ? "Upload a picture" : detail}</span>
          </button>
        ))}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        aria-label="Background image"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void onChooseImage(file);
        }}
      />
      {settings.mode === "custom" ? <button type="button" className={styles.textButton} onClick={() => fileRef.current?.click()}>Replace image</button> : null}

      {hasPicture ? (
        <div className={styles.layouts} role="group" aria-label="How you appear">
          {LAYOUTS.map(({ layout, name, detail }) => (
            <button key={layout} type="button" className={styles.mode} aria-pressed={settings.layout === layout} onClick={() => onChange({ layout })}>
              <strong>{name}</strong>
              <span>{detail}</span>
            </button>
          ))}
        </div>
      ) : null}

      {showAudience ? <><SocietyLiveGateSelector /><PhoneViewSelector /></> : null}

      <div role="status">
        {state === "loading" ? <p className={styles.notice}>Loading the background…</p> : null}
        {notice ? <p className={styles.notice}>{notice}</p> : null}
      </div>
      {state === "failed" ? <button type="button" className={styles.textButton} onClick={onRetry}>Try again</button> : null}

      {hasPicture ? (
        <div className={styles.alignment}>
          <div className={styles.alignmentHeader}>
            <h3>{framed ? "Frame and background" : "Chair alignment"}</h3>
            <button type="button" className={styles.textButton} disabled={aligned} onClick={() => onChange({ offsetX: 0, offsetY: 0, zoom: 1, ...(framed ? { frameSize: DEFAULT_FRAME_SIZE } : { personX: 0.5 }) })}>Reset</button>
          </div>
          {framed ? (
            <label className={styles.slider}>
              <span>Frame size<output>{Math.round(settings.frameSize * 100)}%</output></span>
              <input type="range" min={MIN_FRAME_SIZE} max={MAX_FRAME_SIZE} step={0.01} value={settings.frameSize} onChange={(event) => onChange({ frameSize: Number(event.target.value) })} />
            </label>
          ) : null}
          <label className={styles.slider}>
            <span>Horizontal<output>{percent(settings.offsetX)}</output></span>
            <input type="range" min={-MAX_OFFSET} max={MAX_OFFSET} step={0.005} value={settings.offsetX} onChange={(event) => onChange({ offsetX: Number(event.target.value) })} />
          </label>
          <label className={styles.slider}>
            <span>Vertical<output>{percent(settings.offsetY)}</output></span>
            <input type="range" min={-MAX_OFFSET} max={MAX_OFFSET} step={0.005} value={settings.offsetY} onChange={(event) => onChange({ offsetY: Number(event.target.value) })} />
          </label>
          <label className={styles.slider}>
            <span>Zoom<output>{settings.zoom.toFixed(2)}×</output></span>
            <input type="range" min={MIN_ZOOM} max={MAX_ZOOM} step={0.01} value={settings.zoom} onChange={(event) => onChange({ zoom: Number(event.target.value) })} />
          </label>
          {state === "on" && !framed ? <button type="button" className={styles.textButton} onClick={onCenter}>Center me</button> : null}
          {onAir || framed ? null : (
            <>
              <label className={styles.toggle}>
                <input type="checkbox" checked={settings.guide} onChange={(event) => onChange({ guide: event.target.checked })} />
                Show center guide until you go live
              </label>
              {settings.guide ? (
                <div role="group" aria-label="Guide adjustment" style={{ display: "grid", gap: "0.6rem" }}>
                  <label className={styles.slider}>
                    <span>Guide position<output>{percent(settings.guideOffset)}</output></span>
                    <input
                      type="range"
                      min={-MAX_GUIDE_OFFSET}
                      max={MAX_GUIDE_OFFSET}
                      step={0.005}
                      value={settings.guideOffset}
                      onChange={(event) => onChange({ guideOffset: Number(event.target.value) })}
                    />
                  </label>
                  <label className={styles.slider}>
                    <span>Guide scale<output>{settings.guideScale.toFixed(2)}×</output></span>
                    <input
                      type="range"
                      min={MIN_GUIDE_SCALE}
                      max={MAX_GUIDE_SCALE}
                      step={0.01}
                      value={settings.guideScale}
                      onChange={(event) => onChange({ guideScale: Number(event.target.value) })}
                    />
                  </label>
                  <button type="button" className={styles.textButton} disabled={guideAligned} onClick={() => onChange({ guideOffset: DEFAULT_GUIDE_OFFSET, guideScale: DEFAULT_GUIDE_SCALE })}>Reset Guide</button>
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}

/** Where to sit so the chair frames the shoulders. Only the streamer sees it: it is on the page, not in the video. */
export function AlignmentGuide({ upright = false, guideOffset, guideScale }: { upright?: boolean; guideOffset: number; guideScale: number }) {
  const baseHeight = upright ? 69 : 94;
  return (
    <svg
      className={`${styles.guide} ${upright ? styles.guideUpright : ""}`}
      style={{ bottom: `${guideOffset * 100}%`, height: `${baseHeight * guideScale}%` }}
      viewBox="0 0 200 180"
      preserveAspectRatio="xMidYMax meet"
      aria-hidden="true"
    >
      <path d="M100 0V180" />
      <path d="M100 22c-18 0-28 14-28 34 0 22 12 38 28 38s28-16 28-38c0-20-10-34-28-34Z" />
      <path d="M87 91v14c-4 9-42 10-52 26-6 10-8 28-9 49M113 91v14c4 9 42 10 52 26 6 10 8 28 9 49" />
    </svg>
  );
}
