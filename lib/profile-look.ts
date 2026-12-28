/* How a member's profile banner looks: one of three display modes, a background and where the photo sits. Shared by the
   browser and the server. Nothing here looks at what a photo shows: only the member's choice and the photo's size count. */

export const LOOK_MODES = ['portrait', 'cover', 'signature'] as const;
export type LookMode = typeof LOOK_MODES[number];
export const BACKGROUNDS = ['obsidian', 'platinum', 'champagne', 'midnight', 'rose', 'citron', 'velvet', 'monogram'] as const;
export type LookBackground = typeof BACKGROUNDS[number];

/** Which part of a photo shows: 0 to 100 across and down, and how far it is zoomed in. */
export type Frame = { x: number; y: number; zoom: number };
export type LookChoices = {
  /** null: the member has not chosen, so the photos they have decide. */
  mode: LookMode | null;
  background: LookBackground;
  /** '' uses the first letters of the name. */
  initials: string;
  portrait: Frame;
  /** `whole` shows the entire image instead of filling the space with part of it. */
  cover: Frame & { whole: boolean };
};
/** A photo with its smaller copies. Width and height are 0 for photos from before the sizes were recorded. */
export type LookPicture = { url: string; width: number; height: number; sizes: Array<{ url: string; width: number }> };
export type ProfileLook = LookChoices & {
  picture: LookPicture | null;
  cover_picture: LookPicture | null;
  /** Sent only to the member themselves: a cover they have but have not chosen to show. */
  hidden_cover?: LookPicture;
};

export const MAX_ZOOM = 3;
/** A photo with a side shorter than this many pixels is shown as a circle instead of across the banner. */
export const PORTRAIT_MIN = 320;
const PHONE_WIDTH = 460;

export const defaultChoices = (): LookChoices => ({ mode: null, background: 'obsidian', initials: '', portrait: { x: 50, y: 30, zoom: 1 }, cover: { x: 50, y: 50, zoom: 1, whole: false } });

const between = (value: unknown, low: number, high: number, fallback: number) => {
  const number = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.round(Math.min(high, Math.max(low, number)) * 100) / 100;
};
const cleanFrame = (value: unknown, fallback: Frame): Frame => {
  const frame = (value && typeof value === 'object' ? value : {}) as Partial<Frame>;
  return { x: between(frame.x, 0, 100, fallback.x), y: between(frame.y, 0, 100, fallback.y), zoom: between(frame.zoom, 1, MAX_ZOOM, fallback.zoom) };
};
export const cleanInitials = (value: unknown) => Array.from(typeof value === 'string' ? value.replace(/[^\p{L}\p{N}]/gu, '') : '').slice(0, 3).join('');

/** Whatever was sent or stored, as valid choices. */
export function cleanChoices(value: unknown): LookChoices {
  const data = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const base = defaultChoices();
  return {
    mode: LOOK_MODES.includes(data.mode as LookMode) ? data.mode as LookMode : null,
    background: BACKGROUNDS.includes(data.background as LookBackground) ? data.background as LookBackground : base.background,
    initials: cleanInitials(data.initials),
    portrait: cleanFrame(data.portrait, base.portrait),
    cover: { ...cleanFrame(data.cover, base.cover), whole: (data.cover as { whole?: unknown } | undefined)?.whole === true }
  };
}

export function initialsOf(look: Pick<LookChoices, 'initials'>, name: string) {
  if (look.initials) return look.initials.toUpperCase();
  const words = name.split(/\s+/).map(word => Array.from(word.replace(/[^\p{L}\p{N}]/gu, ''))[0]).filter(Boolean);
  return (words.length > 2 ? [words[0], words[words.length - 1]] : words).join('').toUpperCase() || 'S';
}

/** The mode a visitor sees. Portrait only ever shows for a member who chose it: until they choose, a photo is shown the
    way it was cut, in a circle. Without the photo a mode needs, the next one that works. */
export function shownMode(look: ProfileLook): LookMode {
  const wanted = look.mode ?? 'cover';
  if (wanted === 'portrait' && !look.picture) return look.cover_picture ? 'cover' : 'signature';
  if (wanted === 'cover' && !look.picture && !look.cover_picture) return 'signature';
  if (wanted === 'portrait' && look.picture!.width && Math.min(look.picture!.width, look.picture!.height) < PORTRAIT_MIN) return 'cover';
  return wanted;
}

type Size = { width: number; height: number };
type Box = Size & { left: number; top: number };

/** Where a photo goes in the banner. It is only ever shown at its own size or smaller, so a small photo gets a smaller
    place instead of being stretched. `box` is the place, `image` the photo inside it. */
export function placePicture(stage: Size, photo: Size, frame: Frame & { whole?: boolean }, mode: 'portrait' | 'cover'): { box: Box; image: Box } {
  // On a wide screen a tall photo keeps its shape on the right instead of being cut down to a strip.
  const wanted = mode === 'cover' || stage.width <= PHONE_WIDTH ? stage.width : Math.min(stage.width, stage.height * Math.max(1, photo.width / photo.height));
  let width = Math.min(wanted, photo.width), height = Math.min(stage.height, photo.height);
  const scale = frame.whole ? Math.min(width / photo.width, height / photo.height) : Math.min(1, Math.max(width / photo.width, height / photo.height) * frame.zoom);
  const image = { width: photo.width * scale, height: photo.height * scale };
  if (frame.whole) ({ width, height } = image);
  return {
    box: { width, height, left: mode === 'portrait' ? stage.width - width : (stage.width - width) / 2, top: mode === 'portrait' ? 0 : (stage.height - height) / 2 },
    image: { ...image, left: (width - image.width) * frame.x / 100, top: (height - image.height) * frame.y / 100 }
  };
}
