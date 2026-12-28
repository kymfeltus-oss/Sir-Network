import "server-only";

import { readMotion } from "@/lib/live/motion";
import { isGraphicOnAir, loadProductionConfig } from "@/lib/live/production";
import { normalizeGraphicsPreset, normalizeGraphicsTheme } from "@/lib/owner/graphics-data-plane";

/** What viewers are being shown right now. Both the live room and the studio files it needs are decided by this one read. */
export async function readOnAir(options: { expire?: boolean } = {}) {
  const config = await loadProductionConfig(undefined, options);
  const graphics = config.graphics.presets.map(normalizeGraphicsPreset);
  const motion = await readMotion(graphics).catch((error) => { console.error("[on air] motion read failed:", error); return null; });
  const now = Date.now();
  return {
    countdown: config.countdown?.is_active ? config.countdown : null,
    graphics: graphics.filter((_, index) => isGraphicOnAir(config.graphics.presets[index], now)),
    theme: config.graphics.theme ? normalizeGraphicsTheme(config.graphics.theme) : null,
    motion,
  };
}

/** Whether the studio file at `path` is part of what viewers are being shown. Compares addresses only, never on-screen text. */
export async function isFileOnAir(path: string) {
  // A viewer's request for a picture never writes: isGraphicOnAir already leaves out what has expired.
  const { graphics, theme, motion } = await readOnAir({ expire: false });
  const shown = [...graphics, ...(motion?.loop?.graphics ?? [])];
  return [
    ...shown.flatMap((graphic) => [graphic.mediaUrl, graphic.imageUrl]),
    theme?.custom_logo_url, motion?.cohost?.mediaUrl, motion?.cohost?.speakingUrl, motion?.caption?.audioUrl,
  ].some((url) => url?.split(/[?#]/)[0].endsWith(path));
}
