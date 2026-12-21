/* Gifts that are worn on the streamer's head while they play, keyed by gift catalog id. Shared by the gift catalog
   (lib/monetization/catalog.ts, which tags catalog items with `attachment`) and the gift animation layer, which
   places the asset with the face tracker. Pure data: safe to import on the server and in the browser.

   Placement, in units of the detected face:
   - head: centred `lift` face heights (forehead top, landmark 10, to chin, landmark 152) above landmark 10.
   - eyes: centred on the eye bridge (landmark 168).
   `width` is a multiple of the temple-to-temple distance (landmarks 234 and 454); `aspect` is the asset's
   height / width; `seat` is the fraction of the asset's height, from its top, that sits on the anchor point and the
   point it tilts around. */

export type WearableAttachment = 'head' | 'eyes';

export type Wearable = {
  attachment: WearableAttachment;
  asset: string;
  width: number;
  aspect: number;
  lift: number;
  seat: number;
};

export const WEARABLES: Readonly<Record<string, Wearable>> = {
  crown: { attachment: 'head', asset: '/gifts/wearables/crown.svg', width: 1.25, aspect: 120 / 200, lift: 0.35, seat: 0.5 },
  'diamond-brim': { attachment: 'head', asset: '/gifts/wearables/diamond-brim.svg', width: 1.75, aspect: 150 / 240, lift: 0.35, seat: 0.5 },
  // No glasses gift is in the catalog yet: a catalog gift with the id `shades` is worn on the eyes.
  shades: { attachment: 'eyes', asset: '/gifts/wearables/shades.svg', width: 1.15, aspect: 80 / 220, lift: 0, seat: 0.35 },
};

export function wearableFor(giftId: string | null | undefined): Wearable | null {
  return giftId && Object.prototype.hasOwnProperty.call(WEARABLES, giftId) ? WEARABLES[giftId] : null;
}
