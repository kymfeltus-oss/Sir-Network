'use client';

import { useEffect, useRef, useState } from 'react';
import type { FaceLandmarker, NormalizedLandmark } from '@mediapipe/tasks-vision';
import type { Wearable } from '../../../lib/live/wearables';
import { acquireFaceLandmarker, detectFace, releaseFaceLandmarker } from './faceTracker';
import styles from './LiveOverlay.module.css';

/* A wearable gift (crown, hat, shades) worn by the streamer for a few seconds: it drops onto the head with a bounce,
   follows the head (position, size and tilt) and fades out. The face is found in the largest video under the
   animation layer: the camera preview on the publisher, the stream in the viewer room. While no face is in view
   (still loading, nobody in frame, video unreadable) the gift glides to the centre as a hero instead.

   Detection runs only while a wearable is on screen, at most 30 times a second; placement is smoothed every frame. */

export const WEARABLE_DROP_MS = 700;
export const WEARABLE_TRACK_MS = 5_000;
export const WEARABLE_FADE_MS = 500;
export const WEARABLE_MS = WEARABLE_DROP_MS + WEARABLE_TRACK_MS + WEARABLE_FADE_MS;

const DETECT_INTERVAL_MS = 1000 / 30;
/* A face missing for longer than this hands the gift back to the centre. */
const FACE_LOST_MS = 500;
/* Share of the remaining distance covered per 30 fps frame. */
const SMOOTHING = 0.28;
/* Hero size, as a share of the layer's shorter side, and height of its anchor point. */
const HERO_WIDTH = 0.4;
const HERO_Y = 0.42;

/* Anchor point (layer pixels), width (pixels) and roll (radians, clockwise). */
export type WearablePose = { x: number; y: number; width: number; angle: number };
type Point = { x: number; y: number };

const FOREHEAD_TOP = 10;
const CHIN = 152;
const EYE_BRIDGE = 168;
const TEMPLE_A = 234;
const TEMPLE_B = 454;

/** Where a frame-normalised point lands on screen, given the video's box, object-fit (centred) and mirroring. */
export function framePointToScreen(
  point: { x: number; y: number },
  box: { left: number; top: number; width: number; height: number },
  frame: { width: number; height: number },
  fit: string,
  mirrored: boolean,
): Point {
  let scaleX = box.width / frame.width;
  let scaleY = box.height / frame.height;
  if (fit === 'cover') scaleX = scaleY = Math.max(scaleX, scaleY);
  else if (fit === 'contain') scaleX = scaleY = Math.min(scaleX, scaleY);
  else if (fit === 'scale-down') scaleX = scaleY = Math.min(scaleX, scaleY, 1);
  else if (fit === 'none') scaleX = scaleY = 1;
  const width = frame.width * scaleX;
  const height = frame.height * scaleY;
  const x = box.left + (box.width - width) / 2 + point.x * width;
  const y = box.top + (box.height - height) / 2 + point.y * height;
  return { x: mirrored ? 2 * (box.left + box.width / 2) - x : x, y };
}

/** The wearable's pose on the layer from one face's landmarks, already mapped to screen points. */
export function poseFromFace(wearable: Wearable, at: (index: number) => Point, layer: { left: number; top: number }): WearablePose | null {
  const a = at(TEMPLE_A);
  const b = at(TEMPLE_B);
  // Left-to-right on screen, whichever way the video is mirrored.
  let dx = b.x - a.x;
  let dy = b.y - a.y;
  if (dx < 0) { dx = -dx; dy = -dy; }
  const temples = Math.hypot(dx, dy);
  const top = at(FOREHEAD_TOP);
  const chin = at(CHIN);
  const faceHeight = Math.hypot(chin.x - top.x, chin.y - top.y);
  if (temples < 8 || faceHeight < 8) return null;
  const angle = Math.atan2(dy, dx);
  const base = wearable.attachment === 'eyes' ? at(EYE_BRIDGE) : top;
  // "Up" for a head rolled by `angle` (screen y grows downwards).
  const lift = wearable.lift * faceHeight;
  return { x: base.x + Math.sin(angle) * lift - layer.left, y: base.y - Math.cos(angle) * lift - layer.top, width: temples * wearable.width, angle };
}

function heroPose(layer: DOMRect): WearablePose {
  return { x: layer.width / 2, y: layer.height * HERO_Y, width: Math.min(layer.width, layer.height) * HERO_WIDTH, angle: 0 };
}

/** The playing video that covers most of the layer, or null. */
function largestVideo(layer: DOMRect): HTMLVideoElement | null {
  let best: HTMLVideoElement | null = null;
  let bestArea = 0;
  for (const video of Array.from(document.querySelectorAll('video'))) {
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) continue;
    const rect = video.getBoundingClientRect();
    const width = Math.min(rect.right, layer.right) - Math.max(rect.left, layer.left);
    const height = Math.min(rect.bottom, layer.bottom) - Math.max(rect.top, layer.top);
    const area = width > 0 && height > 0 ? width * height : 0;
    if (area > bestArea) { best = video; bestArea = area; }
  }
  return best;
}

function facePose(wearable: Wearable, video: HTMLVideoElement, landmarks: NormalizedLandmark[], layer: DOMRect): WearablePose | null {
  if (landmarks.length <= TEMPLE_B) return null;
  const box = video.getBoundingClientRect();
  const style = getComputedStyle(video);
  const frame = { width: video.videoWidth, height: video.videoHeight };
  const mirrored = /^matrix\(\s*-/.test(style.transform);
  return poseFromFace(wearable, index => framePointToScreen(landmarks[index], box, frame, style.objectFit, mirrored), layer);
}

const lerp = (from: number, to: number, share: number) => from + (to - from) * share;
const turn = (delta: number) => Math.atan2(Math.sin(delta), Math.cos(delta));

export default function WearableGift({ wearable }: { wearable: Wearable }) {
  const ref = useRef<HTMLDivElement>(null);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    const element = ref.current;
    const layerElement = element?.parentElement;
    if (!element || !layerElement) return;
    let cancelled = false;
    let landmarker: FaceLandmarker | null = null;
    let tracking = true;
    acquireFaceLandmarker().then(loaded => { if (!cancelled) landmarker = loaded; }, () => { tracking = false; });

    let frame = 0;
    let lastDetect = -Infinity;
    let lastSeen = -Infinity;
    let lastFrame = performance.now();
    let face: WearablePose | null = null;
    let current: WearablePose | null = null;
    const fadeTimer = window.setTimeout(() => setLeaving(true), WEARABLE_DROP_MS + WEARABLE_TRACK_MS);

    const tick = (now: number) => {
      if (cancelled) return;
      const layer = layerElement.getBoundingClientRect();
      if (landmarker && tracking && now - lastDetect >= DETECT_INTERVAL_MS) {
        lastDetect = now;
        const video = largestVideo(layer);
        if (video) {
          try {
            const landmarks = detectFace(landmarker, video);
            const pose = landmarks ? facePose(wearable, video, landmarks, layer) : null;
            if (pose) { face = pose; lastSeen = now; }
          } catch {
            // A frame the tracker cannot read (e.g. a cross-origin video): stay in the centre.
            tracking = false;
          }
        }
      }
      const onFace = face !== null && now - lastSeen <= FACE_LOST_MS;
      const goal = onFace && face ? face : heroPose(layer);
      const share = 1 - Math.pow(1 - SMOOTHING, Math.min(100, now - lastFrame) / DETECT_INTERVAL_MS);
      lastFrame = now;
      current = current
        ? { x: lerp(current.x, goal.x, share), y: lerp(current.y, goal.y, share), width: lerp(current.width, goal.width, share), angle: current.angle + turn(goal.angle - current.angle) * share }
        : goal;
      const height = current.width * wearable.aspect;
      element.style.width = `${current.width}px`;
      element.style.height = `${height}px`;
      element.style.transform = `translate3d(${current.x - current.width / 2}px, ${current.y - height * wearable.seat}px, 0) rotate(${current.angle}rad)`;
      element.dataset.mode = onFace ? 'face' : 'hero';
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      window.clearTimeout(fadeTimer);
      releaseFaceLandmarker();
    };
  }, [wearable]);

  return (
    <div ref={ref} className={`${styles.wearable} ${leaving ? styles.wearableOut : ''}`} style={{ transformOrigin: `50% ${wearable.seat * 100}%` }} aria-hidden="true">
      <img className={styles.wearableAsset} src={wearable.asset} alt="" draggable={false} />
    </div>
  );
}
