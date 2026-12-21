'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';

/* The shape of the stream being shown, read from the video's own size: 'landscape' for a desktop webcam (16:9),
   'portrait' for a phone held upright (9:16). StreamFrame.module.css lays the stage out from it. */
export type StreamOrientation = 'landscape' | 'portrait';

/* The stream's video: the largest one in the container that has a picture. */
function streamVideo(container: HTMLElement) {
  let best: HTMLVideoElement | null = null;
  let bestArea = 0;
  container.querySelectorAll('video').forEach(video => {
    const area = video.videoWidth * video.videoHeight;
    if (area > bestArea) { best = video; bestArea = area; }
  });
  return best as HTMLVideoElement | null;
}

/* Watches the videos inside `containerRef` (players come and go as the stream connects) and reports the stream's
   orientation, updating when it changes (a phone turned mid-stream). Landscape until a picture arrives, so nothing
   is cropped meanwhile. Reads only the video elements; it does not touch the players. `active` re-attaches it when
   the container mounts later (the stage appears when the room goes live). */
export function useStreamOrientation(containerRef: RefObject<HTMLElement | null>, active = true): StreamOrientation {
  const [orientation, setOrientation] = useState<StreamOrientation>('landscape');
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let watched: HTMLVideoElement[] = [];
    const update = () => {
      const video = streamVideo(container);
      if (video) setOrientation(video.videoHeight > video.videoWidth ? 'portrait' : 'landscape');
    };
    const unbind = () => watched.forEach(video => { video.removeEventListener('loadedmetadata', update); video.removeEventListener('resize', update); });
    const bind = () => {
      const videos = Array.from(container.querySelectorAll('video'));
      if (videos.length !== watched.length || videos.some((video, index) => video !== watched[index])) {
        unbind();
        watched = videos;
        watched.forEach(video => { video.addEventListener('loadedmetadata', update); video.addEventListener('resize', update); });
      }
      update();
    };
    bind();
    const observer = new MutationObserver(bind);
    observer.observe(container, { childList: true, subtree: true });
    return () => { observer.disconnect(); unbind(); };
  }, [active, containerRef]);
  return orientation;
}

/* Frames drawn per second into the backdrop, and its longer side in pixels: blurred, nothing more is needed. */
const BACKDROP_FPS = 10;
const BACKDROP_SIZE = 48;

/* A blurred copy of the stream behind it, filling the space a whole (uncropped) picture leaves on the screen. A tiny
   canvas redrawn ten times a second from the playing video (no second video, no extra download); it skips frames
   while hidden or while the stylesheet hides it. */
export function StreamBackdrop({ containerRef, className }: { containerRef: RefObject<HTMLElement | null>; className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !container || !context) return;
    const timer = window.setInterval(() => {
      if (document.hidden || !canvas.clientWidth) return;
      const video = streamVideo(container);
      if (!video || video.readyState < 2) return;
      const scale = BACKDROP_SIZE / Math.max(video.videoWidth, video.videoHeight);
      const width = Math.max(1, Math.round(video.videoWidth * scale));
      const height = Math.max(1, Math.round(video.videoHeight * scale));
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      try { context.drawImage(video, 0, 0, width, height); } catch { /* not drawable yet */ }
    }, 1000 / BACKDROP_FPS);
    return () => window.clearInterval(timer);
  }, [containerRef]);
  return <canvas ref={canvasRef} className={className} aria-hidden="true" />;
}
