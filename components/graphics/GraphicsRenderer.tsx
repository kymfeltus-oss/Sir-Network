import type { CSSProperties, PointerEvent, SyntheticEvent } from "react";
import {
  normalizeGraphicsTheme,
  sortGraphicsForRender,
  type GraphicsRenderModel,
  type OwnerGraphicsTheme,
} from "@/lib/owner/graphics-data-plane";
import type { BroadcastMotion as Motion } from "@/lib/owner/broadcast-motion";
import BroadcastMotion from "./BroadcastMotion";
import CreatorGraphic from "./CreatorGraphic";
import { findPlacement } from "@/lib/owner/creator-templates";
import styles from "./GraphicsRenderer.module.css";

type GraphicsRendererProps = {
  graphics: GraphicsRenderModel[];
  theme?: OwnerGraphicsTheme | null;
  /** Timer, rotation loop, stingers and co-host, drawn over the graphics. */
  motion?: Motion | null;
  className?: string;
  interactive?: boolean;
  showInactive?: boolean;
  mediaControls?: boolean;
  /** Live viewers: on a phone, lower thirds, tickers and corner bugs become small tags instead of the sizes set for a wide
      picture. The screen places them with --graphics-bottom and --graphics-left. */
  phoneCompact?: boolean;
  /** Live viewers only: whether they turned the sound on. Without it the co-host's voice is never played. */
  soundOn?: boolean;
  onGraphicPointerDown?: (event: PointerEvent<HTMLDivElement>) => void;
  onGraphicPointerMove?: (event: PointerEvent<HTMLDivElement>) => void;
  onGraphicPointerUp?: (event: PointerEvent<HTMLDivElement>) => void;
  onGraphicPointerCancel?: (event: PointerEvent<HTMLDivElement>) => void;
};

const RENEW_MS = 60_000;

/** A studio video's link runs out after a while. Its own address gives a new one, if this viewer may still have it. */
function renewVideo({ target }: SyntheticEvent) {
  if (!(target instanceof HTMLVideoElement) || !target.src.includes("/api/live/graphics/")) return;
  if (Date.now() - Number(target.dataset.renewedAt ?? 0) < RENEW_MS) return;
  target.dataset.renewedAt = String(Date.now());
  const playing = !target.paused;
  target.load();
  if (playing) void target.play().catch(() => undefined);
}

function graphicPlacementStyle(graphic: GraphicsRenderModel): CSSProperties {
  if (graphic.positionAnchor === "FULLSCREEN" || graphic.layoutMode === "fullscreen" || graphic.layoutMode === "sanctuary_video") {
    return { inset: 0, width: "100%", height: "100%" };
  }

  if (graphic.layoutMode === "ticker") {
    return {
      left: "4%",
      right: "4%",
      bottom: "6%",
      minHeight: `${graphic.heightPercent}%`,
    };
  }

  if (graphic.positionAnchor === "CENTER") {
    return {
      left: "50%",
      top: "50%",
      width: `${graphic.widthPercent}%`,
      minHeight: `${graphic.heightPercent}%`,
      transform: "translate(-50%, -50%)",
    };
  }

  return {
    left: `${graphic.xPercent}%`,
    top: `${graphic.yPercent}%`,
    width: `${graphic.widthPercent}%`,
    minHeight: `${graphic.heightPercent}%`,
  };
}
function graphicClassName(graphic: GraphicsRenderModel) {
  if (graphic.builderKind === "SANCTUARY_VIDEO") return styles.sanctuaryVideo;
  if (graphic.layoutMode === "fullscreen") return styles.fullscreen;
  if (graphic.layoutMode === "ticker") return styles.ticker;
  if (graphic.layoutMode === "corner_bug") return styles.cornerBug;
  return styles.lowerThird;
}

function Graphic({
  graphic,
  theme,
  mediaControls,
  interactive,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
}: {
  graphic: GraphicsRenderModel;
  theme: OwnerGraphicsTheme;
  mediaControls: boolean;
  interactive: boolean;
  onPointerDown?: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerMove?: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerUp?: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerCancel?: (event: PointerEvent<HTMLDivElement>) => void;
}) {
  // Phones set their own place and size; the studio's placement buttons still count there. Placed by hand, nothing changes.
  const pills = findPlacement(null, graphic);
  const hasMedia = Boolean(graphic.mediaUrl);
  const graphicStyle = {
    ...graphicPlacementStyle(graphic),
    zIndex: graphic.zIndex,
    borderRadius: `${theme.corner_radius_px}px`,
    padding: `${theme.padding_px}px`,
    "--graphics-background-opacity": `${theme.background_opacity_percent / 100}`,
  } as CSSProperties;

  return (
    <div
      className={`${styles.graphic} ${graphicClassName(graphic)} ${interactive ? styles.interactiveGraphic : ""}`}
      style={graphicStyle}
      data-graphic-id={graphic.id}
      data-layout-mode={graphic.layoutMode}
      data-builder-kind={graphic.builderKind}
      data-pill-spot={pills?.spot}
      data-pill-size={pills?.size}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      {graphic.mediaUrl ? (
        <video
          className={styles.media}
          src={graphic.mediaUrl}
          autoPlay
          muted
          loop
          playsInline
          controls={mediaControls}
          aria-hidden="true"
        />
      ) : null}
      {hasMedia ? <div className={styles.mediaShade} aria-hidden="true" /> : null}
      {graphic.imageUrl || theme.custom_logo_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className={styles.logo} src={graphic.imageUrl ?? theme.custom_logo_url ?? undefined} alt="" draggable={false} />
      ) : null}
      <div className={styles.copy}>
        <strong>{graphic.primaryText}</strong>
        {graphic.secondaryText ? <span>{graphic.secondaryText}</span> : null}
      </div>
    </div>
  );
}

/** Creator Studio templates have their own look; every other graphic keeps the one it was saved with. */
function AnyGraphic({ phone, ...props }: Parameters<typeof Graphic>[0] & { phone: boolean }) {
  const { graphic, interactive, onPointerDown, onPointerMove, onPointerUp, onPointerCancel } = props;
  if (!graphic.template) return <Graphic {...props} />;
  return <CreatorGraphic graphic={graphic} template={graphic.template} phone={phone} draggable={interactive} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel} />;
}

/** A viewer's question and the owner's answer. The stylesheet places it, clear of a lower third or ticker. */
function PromptCard({ graphic }: { graphic: GraphicsRenderModel }) {
  return (
    <div className={styles.promptStage} style={{ zIndex: graphic.zIndex }}>
      <div className={`${styles.graphic} ${styles.promptCard}`} data-graphic-id={graphic.id} data-layout-mode={graphic.layoutMode}>
        {graphic.secondaryText ? <p className={styles.promptQuestion}>{graphic.secondaryText}</p> : null}
        <p className={styles.promptAnswer}>{graphic.primaryText}</p>
        {graphic.sponsorText ? <p className={styles.promptSponsor}>Presented by <b>{graphic.sponsorText}</b></p> : null}
      </div>
    </div>
  );
}

export default function GraphicsRenderer({
  graphics,
  theme,
  motion = null,
  className = "",
  interactive = false,
  showInactive = false,
  mediaControls = false,
  phoneCompact = false,
  soundOn,
  onGraphicPointerDown,
  onGraphicPointerMove,
  onGraphicPointerUp,
  onGraphicPointerCancel,
}: GraphicsRendererProps) {
  const normalizedTheme = normalizeGraphicsTheme(theme);
  const visibleGraphics = sortGraphicsForRender(graphics).filter((graphic) => showInactive || graphic.isActive);

  return (
    <div
      className={`${styles.root} ${interactive ? styles.interactive : ""} ${phoneCompact ? styles.phoneCompact : ""} ${className}`}
      aria-label={visibleGraphics.length || motion ? "Active broadcast graphics" : undefined}
      onErrorCapture={renewVideo}
    >
      {visibleGraphics.map((graphic) => graphic.layoutMode === "prompt_card" ? <PromptCard key={graphic.id} graphic={graphic} /> : (
        <AnyGraphic
          key={graphic.id}
          phone={phoneCompact}
          graphic={graphic}
          theme={normalizedTheme}
          mediaControls={mediaControls}
          interactive={interactive}
          onPointerDown={onGraphicPointerDown}
          onPointerMove={onGraphicPointerMove}
          onPointerUp={onGraphicPointerUp}
          onPointerCancel={onGraphicPointerCancel}
        />
      ))}
      {motion ? <BroadcastMotion motion={motion} active={visibleGraphics} phone={phoneCompact} soundOn={soundOn} renderGraphic={(graphic) => <AnyGraphic phone={phoneCompact} graphic={graphic} theme={normalizedTheme} mediaControls={false} interactive={false} />} /> : null}
    </div>
  );
}

