"use client";

import { useEffect, useState, type RefObject } from "react";

/** The real sizes behind the host's own picture: what the camera delivers, what is made of it and the screen it fills.
    Phones differ in all three, and a picture that does not fill the screen cannot be explained without them. */
export default function PictureSizes({ video, canvas, composited }: { video: RefObject<HTMLVideoElement | null>; canvas: RefObject<HTMLCanvasElement | null>; composited: boolean }) {
  const [text, setText] = useState("");
  useEffect(() => {
    const read = () => {
      const camera = video.current;
      const picture = canvas.current;
      const parts = [`Camera ${camera?.videoWidth ?? 0}×${camera?.videoHeight ?? 0}`];
      if (composited) parts.push(`Canvas ${picture?.width ?? 0}×${picture?.height ?? 0}`);
      parts.push(`Screen ${window.innerWidth}×${window.innerHeight}`);
      setText(parts.join(" · "));
    };
    read();
    const timer = window.setInterval(read, 1_000);
    return () => window.clearInterval(timer);
  }, [canvas, composited, video]);
  return <span className="rounded-full bg-black/55 px-2.5 py-1 font-mono text-xs text-white/85">{text}</span>;
}
