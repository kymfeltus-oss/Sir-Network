// Types for official-social.mjs (shared by lib/db.ts, lib/social.ts and scripts/migrate-postgres.mjs).

/** A minimal SQL adapter with `?` placeholders. `run` reports how many rows the statement changed. */
export type OfficialDb = {
  get(statement: string, params?: unknown[]): Promise<Record<string, unknown> | null>;
  all(statement: string, params?: unknown[]): Promise<Record<string, unknown>[]>;
  run(statement: string, params?: unknown[]): Promise<{ changes: number }>;
  insert(statement: string, params?: unknown[]): Promise<number>;
  bool(value: unknown): unknown;
};

export type OfficialArt = { word: string; caption: string };
export type OfficialProfile = { handle: string; name: string; bio: string; colors: [string, string, string] };
export type CyclePostTemplate = { key: string; topic: string; body?: string; title?: string; format?: 'text' | 'photo' | 'poll'; art?: OfficialArt; options?: string[] };
export type CycleStoryTemplate = { key: string; topic: string; art: OfficialArt; body?: string };
export type OfficialSeedSummary = { seeded: boolean; accounts: number; posts: number; stories: number; comments: number; circles: number };

export const OFFICIAL_EMAIL_DOMAIN: string;
export const OFFICIAL_SEED_MARKER: string;
export const OFFICIAL_SOCIAL_ACCOUNTS: readonly OfficialProfile[];
export const CYCLE_POST_TEMPLATES: readonly CyclePostTemplate[];
export const CYCLE_STORY_TEMPLATES: readonly CycleStoryTemplate[];
export const CYCLE_COMMENT_TEMPLATES: readonly string[];

export function officialBadgeText(label: unknown, automated: unknown): string;
export function passwordHash(secret: string): string;
export function lockedPasswordHash(): string;
export function officialEmail(handle: string): string;
export function officialAvatar(profile: OfficialProfile): string;
export function officialArtDataUri(handle: string, art: OfficialArt, shape: 'post' | 'story', seed: number): string;
export function insertOfficialRecord(db: OfficialDb, ownerId: number, input: { title?: string; body?: string; format: string; media?: string; options?: string[]; created: number; circleId?: number | null; template?: string }): Promise<number>;
export function seedOfficialSocialAccounts(db: OfficialDb): Promise<OfficialSeedSummary>;
