import type { PromptFlag } from "@/lib/ai/prompt-answers";

/* The AI co-host's notes, voice and approval box, shared by the server and the studio. None of it reaches viewers until
   a line is put on air. */

export type VoiceProvider = "ElevenLabs" | "OpenAI";
export const COHOST_VOICES = [
  { id: "male", label: "Confident Male Host" },
  { id: "female", label: "Warm Female Co-Host" },
  { id: "upbeat", label: "Upbeat Female Co-Host" },
  { id: "hype", label: "Hype Announcer" },
] as const;
export type CohostVoice = (typeof COHOST_VOICES)[number]["id"];
/** Speeds both voice services accept without sounding odd. */
export const SPEED_MIN = 0.8;
export const SPEED_MAX = 1.2;

export const COHOST_LINE_MAX = 220;
export const COHOST_NOTES_MAX = 2_000;
export const COHOST_PERSONA_MAX = 400;
/** Lines kept in the approval box. The oldest ones already aired make room for new ones. */
export const COHOST_LINES_MAX = 20;

export type CohostSettings = { notes: string; persona: string; voice: CohostVoice; speed: number };
export const DEFAULT_COHOST_SETTINGS: CohostSettings = { notes: "", persona: "", voice: "male", speed: 1 };

/** What a line is made from. */
export const COHOST_IDEAS = ["question", "milestone", "welcome", "society", "gifter"] as const;
export type CohostIdea = (typeof COHOST_IDEAS)[number];

export type CohostClip = { url: string; ms: number; voice: CohostVoice; speed: number };
export type CohostLine = {
  id: string;
  /** What it answers or is about, for the owner. */
  about: string;
  text: string;
  flag: PromptFlag;
  note: string;
  /** The voice for exactly this text, once made. */
  clip: CohostClip | null;
  airedAt: number | null;
};

export type CohostStudio = {
  settings: CohostSettings;
  lines: CohostLine[];
  messages: { id: number; author: string; body: string }[];
  voice: VoiceProvider | null;
  writer: boolean;
  live: boolean;
  topGifter: string | null;
  goalPercent: number | null;
  spentDollars: number;
  limitDollars: number;
};
