import type { GraphicLayoutMode, GraphicPositionAnchor, GraphicsBuilderKind } from "@/lib/owner/graphics-data-plane";

/* The Creator Studio templates and where they go on the picture. A template is one optional word saved with a graphic;
   graphics saved before the templates have none and are drawn as they always were. */

export const CREATOR_TEMPLATES = ["nameplate", "society", "topic", "handles", "slate"] as const;
export type CreatorTemplate = (typeof CREATOR_TEMPLATES)[number];
export const cleanCreatorTemplate = (value: unknown): CreatorTemplate | null => CREATOR_TEMPLATES.find((entry) => entry === value) ?? null;

export const SOCIETY_LEVELS = ["Socialite", "Premier", "Founding"] as const;
/** Benefits of each paid level, as the Society page lists them until they are edited there. */
export const SOCIETY_PERKS = ["Member Live access", "Private drops and Premier Live", "Private Q&A and the Founder Room"];

type TemplateInfo = {
  label: string;
  about: string;
  /** The type it is saved as: the database and the Cockpit know only these. */
  kind: Exclude<GraphicsBuilderKind, "SANCTUARY_VIDEO">;
  primaryLabel: string;
  primaryMax: number;
  primary: string;
  secondaryLabel: string;
  secondaryMax: number;
  secondary: string;
  spots: readonly Spot[];
};

export const SPOTS = ["bottom_left", "bottom_center", "top_right", "full"] as const;
export type Spot = (typeof SPOTS)[number];
export const SPOT_LABELS: Record<Spot, string> = { bottom_left: "Bottom Left", bottom_center: "Bottom Center", top_right: "Top Right Bug", full: "Full Screen" };
export const SIZES = ["compact", "standard", "large"] as const;
export type Size = (typeof SIZES)[number];
export const SIZE_LABELS: Record<Size, string> = { compact: "Compact", standard: "Standard", large: "Large" };

/** Several short texts in the one saved line: handles, or a perk for each level. */
export const joinItems = (items: string[]) => items.map((item) => item.replace(/\|/g, "/").trim()).filter(Boolean).join(" | ");
export const splitItems = (text: string | null) => (text ?? "").split("|").map((item) => item.trim()).filter(Boolean);
export const joinPerks = (perks: string[]) => joinItems(SOCIETY_LEVELS.map((level, index) => perks[index]?.trim() ? `${level}: ${perks[index].trim()}` : ""));
export function splitPerks(text: string | null): string[] {
  const items = splitItems(text);
  return SOCIETY_LEVELS.map((level) => items.find((item) => item.startsWith(`${level}:`))?.slice(level.length + 1).trim() ?? "");
}

export const TEMPLATE_INFO: Record<CreatorTemplate, TemplateInfo> = {
  nameplate: { label: "Host and Guest Nameplate", about: "Who is on camera, with the SIR. NETWORK crown.", kind: "LOWER_THIRD", primaryLabel: "Name", primaryMax: 40, primary: "Guest Name", secondaryLabel: "Title or @handle", secondaryMax: 60, secondary: "Title or @handle", spots: SPOTS },
  society: { label: "SIR Society Promo Card", about: "What Socialite, Premier and Founding members get.", kind: "LOWER_THIRD", primaryLabel: "Headline", primaryMax: 40, primary: "Join SIR Society", secondaryLabel: "Perks", secondaryMax: 60, secondary: joinPerks(SOCIETY_PERKS), spots: SPOTS },
  topic: { label: "Show Topic or Question", about: "The question or subject you are talking about.", kind: "LOWER_THIRD", primaryLabel: "Topic or question", primaryMax: 110, primary: "What would you do in this situation?", secondaryLabel: "Small label", secondaryMax: 30, secondary: "Tonight's question", spots: SPOTS },
  handles: { label: "Social Handles and Ticker", about: "A strip that scrolls along the bottom.", kind: "TICKER", primaryLabel: "Lead word", primaryMax: 24, primary: "Follow", secondaryLabel: "Scrolling text", secondaryMax: 56, secondary: joinItems(["@sirwilliamnetwork", "New lives every week", "Join SIR Society"]), spots: ["bottom_center", "bottom_left", "top_right"] },
  slate: { label: "Show Bumper Slate", about: "Starting Soon, Be Right Back or Thanks for Watching.", kind: "SLATE", primaryLabel: "Headline", primaryMax: 40, primary: "Starting Soon", secondaryLabel: "Line below", secondaryMax: 90, secondary: "The show begins in a few moments", spots: ["full", "bottom_left", "bottom_center", "top_right"] },
};

export const SLATES = [
  { primary: "Starting Soon", secondary: "The show begins in a few moments" },
  { primary: "Be Right Back", secondary: "Stay right here, we're coming back" },
  { primary: "Thanks for Watching", secondary: "Follow to know when we go live again" },
];

export type Placement = { layoutMode: GraphicLayoutMode; positionAnchor: GraphicPositionAnchor; xPercent: number; yPercent: number; widthPercent: number; heightPercent: number; zIndex: number };

type Look = CreatorTemplate | "classic";
/** Widths in percent of the picture: compact, standard, large. */
const WIDTHS: Record<Look, { bottom: number[]; bug: number[]; full: number[] }> = {
  nameplate: { bottom: [32, 42, 54], bug: [20, 24, 29], full: [50, 62, 76] },
  society: { bottom: [40, 47, 54], bug: [20, 24, 29], full: [50, 62, 76] },
  topic: { bottom: [40, 52, 64], bug: [22, 26, 31], full: [56, 70, 84] },
  handles: { bottom: [44, 56, 68], bug: [22, 26, 31], full: [] },
  slate: { bottom: [34, 42, 50], bug: [20, 24, 29], full: [64, 80, 96] },
  classic: { bottom: [36, 54, 70], bug: [18, 24, 31], full: [100, 100, 100] },
};
const STRIP_HEIGHTS = [5, 7, 9];
const CLASSIC_HEIGHTS = [14, 20, 26];
/* Cards stop at 87% of the height, above the strip's place, and grow upward from there. A bug starts below the
   unmute button. Both stay clear of the middle, where the faces are. */
const CARD_BOTTOM = 87;
const STRIP_BOTTOM = 97;
const BUG_TOP = 14;
const EDGE = 4;

export function placeGraphic(template: CreatorTemplate | null, spot: Spot, size: Size): Placement {
  const look = template ?? "classic";
  const step = SIZES.indexOf(size);
  if (template === "handles") {
    const heightPercent = STRIP_HEIGHTS[step];
    const top = spot === "top_right";
    // Centred, the strip runs from edge to edge.
    const widthPercent = top ? WIDTHS.handles.bug[step] : spot === "bottom_left" ? WIDTHS.handles.bottom[step] : 100 - 2 * EDGE;
    return { layoutMode: "ticker", positionAnchor: top ? "TOP_RIGHT" : "BOTTOM_LEFT", xPercent: top ? 100 - EDGE - widthPercent : EDGE, yPercent: top ? BUG_TOP : STRIP_BOTTOM - heightPercent, widthPercent, heightPercent, zIndex: 20 };
  }
  if (spot === "full") {
    // A full template covers every other graphic, but not a Show Motion countdown (30).
    return { layoutMode: "fullscreen", positionAnchor: "FULLSCREEN", xPercent: 0, yPercent: 0, widthPercent: WIDTHS[look].full[step] ?? 100, heightPercent: 100, zIndex: template ? 25 : 4 };
  }
  if (spot === "top_right") {
    const widthPercent = WIDTHS[look].bug[step];
    return { layoutMode: "corner_bug", positionAnchor: "TOP_RIGHT", xPercent: 100 - EDGE - widthPercent, yPercent: BUG_TOP, widthPercent, heightPercent: 8, zIndex: 12 };
  }
  const widthPercent = WIDTHS[look].bottom[step];
  const heightPercent = template ? 10 : CLASSIC_HEIGHTS[step];
  return { layoutMode: "lower_third", positionAnchor: "BOTTOM_LEFT", xPercent: spot === "bottom_center" ? (100 - widthPercent) / 2 : EDGE, yPercent: CARD_BOTTOM - heightPercent, widthPercent, heightPercent, zIndex: 10 };
}

/** The pills that describe a saved placement, or null when it was set by hand. */
export function findPlacement(template: CreatorTemplate | null, place: Placement): { spot: Spot; size: Size } | null {
  const spots = template ? TEMPLATE_INFO[template].spots : SPOTS;
  for (const spot of spots) {
    for (const size of ["standard", "compact", "large"] as const) {
      const made = placeGraphic(template, spot, size);
      if (made.layoutMode === place.layoutMode && made.positionAnchor === place.positionAnchor && (["xPercent", "yPercent", "widthPercent", "heightPercent"] as const).every((key) => made[key] === place[key])) return { spot, size };
    }
  }
  return null;
}
