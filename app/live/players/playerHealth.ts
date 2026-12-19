/* What a live player reports to its page: still connecting, actually playing frames, or lost and retrying. */
export type PlayerHealth = "connecting" | "playing" | "reconnecting";
