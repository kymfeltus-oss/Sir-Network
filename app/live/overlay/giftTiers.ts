/* Client-side gift thresholds shared by the gift drawer and the animation layer. */

/* Quantity steps in the gift drawer. The server caps a send at MAX_GIFT_QUANTITY (99, lib/monetization/config.ts). */
export const GIFT_QUANTITIES = [1, 5, 10, 25, 99] as const;

/* A gift event worth this many coins or more (coin cost x quantity) plays as a full-screen takeover, and sending one
   from the drawer takes a second tap to confirm. */
export const TAKEOVER_MIN_COINS = 1_000;
