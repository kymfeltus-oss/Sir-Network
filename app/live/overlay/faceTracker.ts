'use client';

import type { FaceLandmarker, NormalizedLandmark } from '@mediapipe/tasks-vision';

/* Client-side face tracking for wearable gifts (WearableGift), with MediaPipe's FaceLandmarker. Nothing runs on the
   server and nothing touches the database: the library is loaded the first time a wearable gift plays, from
   MediaPipe's CDN pinned to the installed version (package.json pins @mediapipe/tasks-vision exactly, so the WASM
   always matches the JS), and the model comes from Google's model storage. The Content-Security-Policy in proxy.ts
   allows these two hosts and WebAssembly compilation. */

const MEDIAPIPE_VERSION = '1.5.0';
const WASM_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`;
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
/* The landmarker stays loaded for back-to-back wearables and is closed this long after the last one ends. */
const IDLE_CLOSE_MS = 60_000;

let loading: Promise<FaceLandmarker> | null = null;
let users = 0;
let idleTimer: number | undefined;
let lastTimestamp = 0;

async function createLandmarker(): Promise<FaceLandmarker> {
  const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
  const fileset = await FilesetResolver.forVisionTasks(WASM_BASE);
  const options = (delegate: 'GPU' | 'CPU') => ({
    baseOptions: { modelAssetPath: MODEL_URL, delegate },
    runningMode: 'VIDEO' as const,
    numFaces: 1,
  });
  try {
    return await FaceLandmarker.createFromOptions(fileset, options('GPU'));
  } catch {
    // No usable WebGL on this device: the CPU path is slower but fine at 30 fps for one face.
    return FaceLandmarker.createFromOptions(fileset, options('CPU'));
  }
}

/** Starts loading the landmarker (once) and holds it until releaseFaceLandmarker(). */
export function acquireFaceLandmarker(): Promise<FaceLandmarker> {
  users += 1;
  window.clearTimeout(idleTimer);
  if (!loading) {
    const pending = createLandmarker();
    loading = pending;
    // A failed load (offline, blocked) is retried by the next wearable instead of being remembered.
    pending.catch(() => { if (loading === pending) loading = null; });
  }
  return loading;
}

export function releaseFaceLandmarker() {
  users = Math.max(0, users - 1);
  if (users > 0) return;
  window.clearTimeout(idleTimer);
  idleTimer = window.setTimeout(() => {
    const current = loading;
    loading = null;
    void current?.then(landmarker => landmarker.close()).catch(() => undefined);
  }, IDLE_CLOSE_MS);
}

/** The first face's landmarks in the video's current frame (normalised to the frame), or null when none is found. */
export function detectFace(landmarker: FaceLandmarker, video: HTMLVideoElement): NormalizedLandmark[] | null {
  // VIDEO mode needs strictly increasing timestamps, across every video and every landmarker instance.
  const timestamp = Math.max(lastTimestamp + 1, performance.now());
  lastTimestamp = timestamp;
  return landmarker.detectForVideo(video, timestamp).faceLandmarks[0] ?? null;
}
