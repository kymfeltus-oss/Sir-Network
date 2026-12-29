import type { PromptDraft } from "@/lib/ai/prompt-answers";

/** Longest answer and sponsor name that fit the on-screen card. */
export const REACTOR_ANSWER_MAX = 180;
export const REACTOR_SPONSOR_MAX = 40;
export const REACTOR_QUESTION_MAX = 500;
/** How long a card can stay on screen, in seconds. 0 is until it is taken off. */
export const REACTOR_SECONDS = [15, 30, 60, 0];
/** AI spending limits per show the owner can choose from, in dollars. */
export const REACTOR_LIMITS = [1, 2, 5, 10];

export type ReactorItem = { id: string; author: string; question: string; fromChat: boolean; draft: PromptDraft | null; draftError: string | null; drafting: boolean };

export type ReactorState = {
  connected: boolean;
  live: boolean;
  messages: { id: number; author: string; body: string; createdAt: string }[];
  items: ReactorItem[];
  onAir: { id: string; question: string; answer: string; until: string | null } | null;
  history: { id: string; actor: string; question: string; answer: string; sponsor: string | null; at: string }[];
  spentDollars: number;
  limitDollars: number;
};
