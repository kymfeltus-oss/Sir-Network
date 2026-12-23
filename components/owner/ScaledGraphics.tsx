"use client";

import { useEffect, useRef, useState } from "react";
import GraphicsRenderer from "@/components/graphics/GraphicsRenderer";
import type { BroadcastMotion } from "@/lib/owner/broadcast-motion";
import type { GraphicsRenderModel, OwnerGraphicsTheme } from "@/lib/owner/graphics-data-plane";

/** The active graphics, drawn as wide as the window and scaled down to this screen. Their text is sized from the
    window's width, so drawn straight into the smaller screen it would come out larger than viewers see it. */
export default function ScaledGraphics({ graphics, theme, motion }: { graphics: GraphicsRenderModel[]; theme: OwnerGraphicsTheme | null; motion: BroadcastMotion | null }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const measure = () => setScale(box.clientWidth / window.innerWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    window.addEventListener("resize", measure);
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
  }, []);
  return <div ref={boxRef} style={{ position: "absolute", inset: 0, zIndex: 4, overflow: "hidden", pointerEvents: "none" }}>{scale ? <div style={{ transformOrigin: "0 0", transform: `scale(${scale})`, width: `${100 / scale}%`, height: `${100 / scale}%` }}><GraphicsRenderer graphics={graphics} theme={theme} motion={motion} /></div> : null}</div>;
}
