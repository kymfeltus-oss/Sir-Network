/* Bundled art for gifts. System emoji look flat and differ per device, so gifts the catalog lists as Unicode get a
   custom SVG here, keyed by gift id. The catalog rows (and the art stored on past gift events) are left as they are;
   this is applied when they are read. Client-safe. */
const GIFT_ART: Record<string, string> = {
  rose: '/gifts/rose.svg',
  clap: '/reactions/clap.svg',
  fire: '/reactions/fire.svg',
  'heart-hands': '/gifts/heart-hands.svg',
  mic: '/gifts/mic.svg',
};

/* For a gift with no art of its own (one added to the catalog later as Unicode). */
export const GENERIC_GIFT_ART = '/gifts/gift.svg';

function imagePath(value: string) {
  return value.startsWith('/') || value.startsWith('https://');
}

/* The image a gift renders as: its bundled art, else its own image, else the generic gift box. Never Unicode text. */
export function giftArtSource(giftId: string, assetType: string, assetValue: string) {
  if (Object.prototype.hasOwnProperty.call(GIFT_ART, giftId)) return GIFT_ART[giftId];
  if (assetType !== 'unicode' && imagePath(assetValue)) return assetValue;
  return GENERIC_GIFT_ART;
}

/* The catalog and feed fields for a gift, with Unicode replaced by bundled art (as an SVG asset). */
export function giftArtFields(giftId: string, assetType: string, assetValue: string) {
  const source = giftArtSource(giftId, assetType, assetValue);
  return source === assetValue ? { assetType, assetValue } : { assetType: 'svg', assetValue: source };
}
