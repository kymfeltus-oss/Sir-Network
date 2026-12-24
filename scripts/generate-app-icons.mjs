/* Draws every app icon and splash screen from the gold crown logo: node scripts/generate-app-icons.mjs
   Run it again after changing the logo, then `npx cap sync` and a new store build. */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const root = path.join(import.meta.dirname, '..');
const OBSIDIAN = '#09090b';
// The logo without the empty black around it.
const logo = await sharp(path.join(root, 'public/assets/sir-network-gold-crown-logo.webp')).extract({ left: 178, top: 50, width: 1186, height: 848 }).png().toBuffer();

/** The logo centred on obsidian, `share` of `basis` (default: the width) wide. "lighten" melts the logo's black into the background. */
async function draw(file, width, height, share, { basis = width, round = false } = {}) {
  const mark = await sharp(logo).resize({ width: Math.round(basis * share) }).toBuffer();
  let image = sharp({ create: { width, height, channels: 3, background: OBSIDIAN } }).composite([{ input: mark, blend: 'lighten' }]);
  if (round) {
    const circle = Buffer.from(`<svg width="${width}" height="${height}"><circle cx="${width / 2}" cy="${height / 2}" r="${width / 2}"/></svg>`);
    image = sharp(await image.png().toBuffer()).ensureAlpha().composite([{ input: circle, blend: 'dest-in' }]);
  } else image = sharp(await image.png().toBuffer()).removeAlpha();
  const target = path.join(root, file);
  await mkdir(path.dirname(target), { recursive: true });
  await image.png({ compressionLevel: 9 }).toFile(target);
}

// Web
await draw('public/icons/icon-192.png', 192, 192, 0.86);
await draw('public/icons/icon-512.png', 512, 512, 0.86);
await draw('public/icons/icon-maskable-512.png', 512, 512, 0.64);
await draw('public/apple-touch-icon.png', 180, 180, 0.86);
await draw('capacitor-www/logo.png', 480, 344, 1);

// iOS: one 1024 icon without transparency, and a square splash that phones crop to its middle.
const assets = 'ios/App/App/Assets.xcassets';
await draw(`${assets}/AppIcon.appiconset/AppIcon-512@2x.png`, 1024, 1024, 0.86);
for (const name of ['splash-2732x2732', 'splash-2732x2732-1', 'splash-2732x2732-2']) await draw(`${assets}/Splash.imageset/${name}.png`, 2732, 2732, 0.3);

// Android
const res = 'android/app/src/main/res';
for (const [density, scale] of [['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]]) {
  await draw(`${res}/mipmap-${density}/ic_launcher.png`, 48 * scale, 48 * scale, 0.86);
  await draw(`${res}/mipmap-${density}/ic_launcher_round.png`, 48 * scale, 48 * scale, 0.76, { round: true });
  // Launchers cut a shape out of the middle, so the logo stays inside the 66 of 108 that is always shown.
  await draw(`${res}/mipmap-${density}/ic_launcher_foreground.png`, 108 * scale, 108 * scale, 0.5);
}
await draw(`${res}/drawable-nodpi/splash_icon.png`, 1152, 1152, 0.54);
await draw(`${res}/drawable/splash.png`, 480, 320, 0.6, { basis: 320 });
for (const [density, long, short] of [['mdpi', 480, 320], ['hdpi', 800, 480], ['xhdpi', 1280, 720], ['xxhdpi', 1600, 960], ['xxxhdpi', 1920, 1280]]) {
  await draw(`${res}/drawable-land-${density}/splash.png`, long, short, 0.6, { basis: short });
  await draw(`${res}/drawable-port-${density}/splash.png`, short, long, 0.6);
}
