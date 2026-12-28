/* The soundboard's sounds and how each is played. The files themselves are never changed. */

export type SoundId = "praise-break" | "praise-teaser" | "applause" | "ooooh" | "ahhhh" | "laughter" | "gasp";

/** One of each can play at the same time; a sound only replaces another of its own kind. */
export type SoundKind = "music" | "reaction";

export type Sound = {
  id: SoundId;
  name: string;
  kind: SoundKind;
  file: string;
  /** Brings every sound to the same loudness, about -16 LUFS at full volume, with its peaks below full scale. */
  trimDb: number;
  /** Where to start, past silence at the beginning of the file (seconds). */
  startAt: number;
  /** Repeats until stopped, every `every` seconds; the end and the start overlap for `blend` seconds. */
  loop?: { every: number; blend: number };
};

export const SOUNDS: readonly Sound[] = [
  // 25 beats of its 155 a minute: the longest stretch after which the rhythm falls where it began.
  { id: "praise-break", name: "Praise Break", kind: "music", file: "/api/owner/sounds/praise-break", trimDb: -3.6, startAt: 0, loop: { every: 9.675, blend: 0.12 } },
  { id: "praise-teaser", name: "Praise Break Teaser", kind: "music", file: "/api/owner/sounds/praise-teaser", trimDb: -2.1, startAt: 1.28 },
  { id: "applause", name: "Applause", kind: "reaction", file: "/api/owner/sounds/applause", trimDb: 0, startAt: 0 },
  { id: "ooooh", name: "Ooooh", kind: "reaction", file: "/api/owner/sounds/ooooh", trimDb: 0, startAt: 0 },
  { id: "ahhhh", name: "Ahhhh", kind: "reaction", file: "/api/owner/sounds/ahhhh", trimDb: 0, startAt: 0 },
  { id: "laughter", name: "Laughter", kind: "reaction", file: "/api/owner/sounds/laughter", trimDb: 0, startAt: 0 },
  { id: "gasp", name: "Gasp", kind: "reaction", file: "/api/owner/sounds/gasp", trimDb: 0, startAt: 0 },
];

export const DEFAULT_VOLUME = 0.8;
export type Volumes = Record<SoundId, number>;

const clamp = (value: number) => Math.min(1, Math.max(0, value));

/** Slider position to gain: squared, so the slider feels even to the ear. Never more than the sound's own level. */
export function volumeGain(sound: Sound, volume: number) {
  return clamp(volume) ** 2 * 10 ** (sound.trimDb / 20);
}

export function readVolumes(saved: string | null): Volumes {
  let stored: Partial<Record<SoundId, unknown>> = {};
  try { stored = (JSON.parse(saved ?? "{}") as typeof stored | null) ?? {}; } catch { /* Unreadable: the usual volumes. */ }
  const of = (id: SoundId) => { const value = stored[id]; return typeof value === "number" && Number.isFinite(value) ? clamp(value) : DEFAULT_VOLUME; };
  return Object.fromEntries(SOUNDS.map(({ id }) => [id, of(id)])) as Volumes;
}

/** Blends the start of a loop into its end, in place. Playing `blend` to `every + blend` over and over then has no seam. */
export function blendLoop(samples: Float32Array, sampleRate: number, { every, blend }: { every: number; blend: number }) {
  const from = Math.round(every * sampleRate);
  const length = Math.min(Math.round(blend * sampleRate), samples.length - from);
  for (let i = 0; i < length; i += 1) {
    const angle = ((i + 1) / length) * (Math.PI / 2);
    samples[from + i] = samples[from + i] * Math.cos(angle) + samples[i] * Math.sin(angle);
  }
}

const KNEE = 0.8;
const CEILING = 0.97;
/** Covers inputs from -2 to 2. */
export const CURVE_RANGE = 2;

/** Leaves everything up to 80% exactly as it is and bends what is louder, so voice and sound together never clip. */
export function ceilingCurve(points = 8_193) {
  const curve = new Float32Array(points);
  for (let i = 0; i < points; i += 1) {
    const input = ((i / (points - 1)) * 2 - 1) * CURVE_RANGE;
    const size = Math.abs(input);
    curve[i] = size <= KNEE ? input : Math.sign(input) * (KNEE + (CEILING - KNEE) * Math.tanh((size - KNEE) / (CEILING - KNEE)));
  }
  return curve;
}
