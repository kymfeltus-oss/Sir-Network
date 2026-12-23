import type { CSSProperties, PointerEvent } from "react";
import { SOCIETY_LEVELS, splitItems, splitPerks, type CreatorTemplate } from "@/lib/owner/creator-templates";
import type { GraphicsRenderModel } from "@/lib/owner/graphics-data-plane";
import styles from "./CreatorGraphic.module.css";

const LOGO = "/assets/sir-network-gold-crown-logo.webp";

type Handler = (event: PointerEvent<HTMLDivElement>) => void;
type Props = { graphic: GraphicsRenderModel; template: CreatorTemplate; phone: boolean; draggable: boolean; onPointerDown?: Handler; onPointerMove?: Handler; onPointerUp?: Handler; onPointerCancel?: Handler };

function Mark({ src }: { src: string | null }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <div className={styles.mark} data-own={Boolean(src)}><img src={src ?? LOGO} alt="" draggable={false} /></div>;
}

function Nameplate({ graphic }: { graphic: GraphicsRenderModel }) {
  return <div className={styles.nameplate}><Mark src={graphic.imageUrl} /><div className={styles.words}><p className={styles.name}>{graphic.primaryText}</p>{graphic.secondaryText ? <p className={styles.role}>{graphic.secondaryText}</p> : null}</div></div>;
}

function Topic({ graphic }: { graphic: GraphicsRenderModel }) {
  return <div className={styles.topic}><div className={styles.words}>{graphic.secondaryText ? <p className={styles.label}>{graphic.secondaryText}</p> : null}<p className={styles.question}>{graphic.primaryText}</p></div><Mark src={graphic.imageUrl} /></div>;
}

function Society({ graphic }: { graphic: GraphicsRenderModel }) {
  const perks = splitPerks(graphic.secondaryText);
  return <div className={styles.society}>
    <header><Mark src={graphic.imageUrl} /><p>{graphic.primaryText}</p></header>
    <ul>{SOCIETY_LEVELS.map((level, index) => perks[index] ? <li key={level}><b>{level}</b>{perks[index]}</li> : null)}</ul>
  </div>;
}

function Handles({ graphic }: { graphic: GraphicsRenderModel }) {
  const items = splitItems(graphic.secondaryText);
  const seconds = Math.max(16, Math.round((graphic.secondaryText?.length ?? 0) * 0.28));
  // Two copies, moved by exactly one: the strip never shows a gap or a jump.
  const copy = (hidden: boolean) => <ul aria-hidden={hidden || undefined}>{items.map((item, index) => <li key={index}>{item}</li>)}</ul>;
  return <div className={styles.handles}><b>{graphic.primaryText}</b><div className={styles.track} style={{ "--seconds": `${seconds}s` } as CSSProperties}>{copy(false)}{copy(true)}</div></div>;
}

function Slate({ graphic }: { graphic: GraphicsRenderModel }) {
  return <div className={styles.slate}><Mark src={null} /><p className={styles.headline}>{graphic.primaryText}</p>{graphic.secondaryText ? <p className={styles.below}>{graphic.secondaryText}</p> : null}</div>;
}

const BODIES = { nameplate: Nameplate, topic: Topic, society: Society, handles: Handles, slate: Slate };

/** A Creator Studio template on the picture. Its text is sized from its own width, so a size is only a width. */
export default function CreatorGraphic({ graphic, template, phone, draggable, onPointerDown, onPointerMove, onPointerUp, onPointerCancel }: Props) {
  const Body = BODIES[template];
  const full = graphic.positionAnchor === "FULLSCREEN";
  const spot = full ? "full" : graphic.positionAnchor.startsWith("TOP") ? "top" : "bottom";
  const centered = !full && template !== "handles" && Math.abs(graphic.xPercent + graphic.widthPercent / 2 - 50) < 1;
  // A strip's words follow its height and not its length.
  const text = 1.7 * (92 / graphic.widthPercent) * (graphic.heightPercent / 7);
  const style = { "--text": `${text}cqw`, "--rows": graphic.heightPercent, zIndex: graphic.zIndex, "--x": `${graphic.xPercent}%`, "--y": `${graphic.yPercent}%`, "--w": `${graphic.widthPercent}%`, "--h": `${graphic.heightPercent}%` } as CSSProperties;
  const backdrop = template === "slate";
  return (
    <div
      className={`${styles.slot} ${phone ? styles.phone : ""} ${draggable && !full ? styles.draggable : ""}`}
      style={style}
      data-graphic-id={graphic.id}
      data-layout-mode={graphic.layoutMode}
      data-creator={template}
      data-spot={spot}
      data-align={centered ? "center" : undefined}
      data-wide={template === "handles" && graphic.widthPercent > 80}
      data-bug={graphic.layoutMode === "corner_bug"}
      onPointerDown={full ? undefined : onPointerDown}
      onPointerMove={full ? undefined : onPointerMove}
      onPointerUp={full ? undefined : onPointerUp}
      onPointerCancel={full ? undefined : onPointerCancel}
    >
      {backdrop && graphic.mediaUrl ? <video className={styles.backdrop} src={graphic.mediaUrl} autoPlay muted loop playsInline aria-hidden="true" />
        // eslint-disable-next-line @next/next/no-img-element
        : backdrop && graphic.imageUrl ? <img className={styles.backdrop} src={graphic.imageUrl} alt="" draggable={false} /> : null}
      <div className={styles.card}><Body graphic={graphic} /></div>
    </div>
  );
}
