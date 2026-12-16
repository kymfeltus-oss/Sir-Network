"use client";

import { useEffect, type RefObject } from "react";

const PHONE_QUERY = "(max-width: 600px)";

function pinnedHeight(element: Element | null, positions: string[]): number {
  if (!(element instanceof HTMLElement)) return 0;
  return positions.includes(getComputedStyle(element).position) ? element.getBoundingClientRect().height : 0;
}

/* Keep re-aligning for this long after the stage appears, while things above it (links, notices) finish loading. */
const ALIGN_WINDOW_MS = 10_000;

/* Phones only: tells the framed stage how tall the site header (sticky, top) and the main menu (fixed, bottom)
   are, so it can fill exactly the screen between them, and brings the stage into view when it first appears.
   If content above it loads late and pushes it down, it re-aligns, but never once the viewer has scrolled,
   touched or typed. */
export function useFitStage(stageRef: RefObject<HTMLElement | null>, enabled: boolean) {
  useEffect(() => {
    const stage = stageRef.current;
    if (!enabled || !stage) return;
    const phone = window.matchMedia(PHONE_QUERY);
    const header = Array.from(document.querySelectorAll("header")).find((element) => pinnedHeight(element, ["sticky", "fixed"]) > 0) ?? null;
    const menu = document.querySelector('nav[aria-label="Main navigation"]');

    const measure = () => {
      stage.style.setProperty("--stage-top", `${Math.round(pinnedHeight(header, ["sticky", "fixed"]))}px`);
      stage.style.setProperty("--stage-bottom", `${Math.round(pinnedHeight(menu, ["fixed"]))}px`);
    };
    measure();

    // Only while the viewer hasn't taken over: already scrolled down on arrival, or any touch, wheel, key or click.
    let aligning = window.scrollY <= 24;
    const viewerTookOver = () => { aligning = false; };
    const takeoverEvents = ["touchstart", "wheel", "keydown", "mousedown"] as const;
    takeoverEvents.forEach((name) => window.addEventListener(name, viewerTookOver, { passive: true }));
    const stopTimer = window.setTimeout(viewerTookOver, ALIGN_WINDOW_MS);
    let alignFrame = 0;
    const align = () => {
      window.cancelAnimationFrame(alignFrame);
      alignFrame = window.requestAnimationFrame(() => {
        if (!aligning || !phone.matches) return;
        const top = pinnedHeight(header, ["sticky", "fixed"]);
        const target = Math.max(0, Math.round(window.scrollY + stage.getBoundingClientRect().top - top));
        if (Math.abs(target - window.scrollY) > 1) window.scrollTo({ top: target, behavior: "smooth" });
      });
    };
    align();

    const resize = new ResizeObserver(() => { measure(); align(); });
    if (header) resize.observe(header);
    if (menu) resize.observe(menu);
    // The page growing or shrinking above the stage moves it; re-align (within the window above).
    const pageResize = new ResizeObserver(align);
    pageResize.observe(document.body);
    window.addEventListener("resize", measure);
    phone.addEventListener("change", measure);
    return () => {
      window.cancelAnimationFrame(alignFrame);
      window.clearTimeout(stopTimer);
      takeoverEvents.forEach((name) => window.removeEventListener(name, viewerTookOver));
      resize.disconnect();
      pageResize.disconnect();
      window.removeEventListener("resize", measure);
      phone.removeEventListener("change", measure);
    };
  }, [enabled, stageRef]);
}
