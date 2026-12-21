/* Live reactions: the set viewers pick from and the 3D art each one floats as (public/reactions/). Client-safe. */
export const LIVE_REACTION_SET = [
  { key: 'heart', label: 'Like', asset: '/reactions/heart.svg' },
  { key: 'fire', label: 'Fire', asset: '/reactions/fire.svg' },
  { key: 'crown', label: 'Crown', asset: '/reactions/crown.svg' },
  { key: 'diamond', label: 'Diamond', asset: '/reactions/diamond.svg' },
  { key: 'laugh', label: 'Hype laugh', asset: '/reactions/laugh.svg' },
  { key: 'clap', label: 'Clap', asset: '/reactions/clap.svg' },
  { key: 'hundred', label: '100', asset: '/reactions/hundred.svg' },
] as const;

export type LiveReactionKey = (typeof LIVE_REACTION_SET)[number]['key'];
export type LiveReactionArt = (typeof LIVE_REACTION_SET)[number];

/* Keys from the earlier reaction set, still sent by older clients and stored for past broadcasts. They stay accepted
   and float as the nearest new art. */
const LEGACY_REACTIONS: Record<string, LiveReactionKey> = { like: 'heart', wow: 'laugh' };

/* Every key the server accepts. */
export const ACCEPTED_LIVE_REACTIONS: readonly string[] = [...LIVE_REACTION_SET.map(reaction => reaction.key), ...Object.keys(LEGACY_REACTIONS)];

/* The current key a stored or received reaction is shown as; anything unknown floats as a heart. */
export function canonicalReaction(value: string): LiveReactionKey {
  const key = value.trim().toLowerCase();
  const current = LIVE_REACTION_SET.find(reaction => reaction.key === key);
  return current ? current.key : LEGACY_REACTIONS[key] ?? 'heart';
}

export function reactionArt(value: string): LiveReactionArt {
  const key = canonicalReaction(value);
  return LIVE_REACTION_SET.find(reaction => reaction.key === key) ?? LIVE_REACTION_SET[0];
}
