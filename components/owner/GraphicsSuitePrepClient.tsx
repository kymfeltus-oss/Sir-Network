"use client";

import { type FormEvent, type PointerEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Captions, Crown, IdCard, Loader2, MessageCircleQuestion, Monitor, Pencil, Plus, Radio, RotateCcw, Save, Smartphone, Trash2, Tv, Upload, X } from "lucide-react";
import {
  createGraphicsPreviewModel, decodeGraphicsPresetMetadata, formatGraphicsTypeLabel, getGraphicsTypeHelp, isGraphicsPresetExpired, normalizeGraphicsTheme, OWNER_GRAPHICS_DEFAULT_THEME,
  type GraphicLayoutMode, type GraphicPositionAnchor, type GraphicsBuilderKind, type GraphicsPresetType, type OwnerGraphicsPreset, type OwnerGraphicsPresetMetadata, type OwnerGraphicsTheme,
} from "@/lib/owner/graphics-data-plane";
import {
  CREATOR_TEMPLATES, findPlacement, joinItems, joinPerks, placeGraphic, SIZE_LABELS, SIZES, SLATES, SOCIETY_LEVELS, SPOT_LABELS, splitItems, splitPerks, SPOTS, TEMPLATE_INFO,
  type CreatorTemplate, type Placement, type Size, type Spot,
} from "@/lib/owner/creator-templates";
import StagePreview, { type StageShape } from "./StagePreview";
import styles from "./GraphicsSuitePrepClient.module.css";

const TEMPLATE_ICONS: Record<CreatorTemplate, typeof IdCard> = { nameplate: IdCard, society: Crown, topic: MessageCircleQuestion, handles: Captions, slate: Tv };
const CLASSIC_LAYOUTS: { value: GraphicLayoutMode; label: string }[] = [
  { value: "lower_third", label: "Lower third" }, { value: "fullscreen", label: "Full screen" }, { value: "partial", label: "Partial" },
  { value: "ticker", label: "Ticker" }, { value: "corner_bug", label: "Corner bug" }, { value: "sanctuary_video", label: "Roll-in video" },
];
const ANCHORS: { value: GraphicPositionAnchor; label: string }[] = [
  { value: "FULLSCREEN", label: "Full screen" }, { value: "BOTTOM_LEFT", label: "Bottom left" }, { value: "BOTTOM_RIGHT", label: "Bottom right" },
  { value: "TOP_LEFT", label: "Top left" }, { value: "TOP_RIGHT", label: "Top right" }, { value: "CENTER", label: "Center" },
];
const DURATIONS = [{ value: "manual", label: "Until I remove it" }, { value: "15", label: "15 sec" }, { value: "30", label: "30 sec" }, { value: "custom", label: "Custom" }] as const;
type DurationMode = (typeof DURATIONS)[number]["value"];
const MAX_ITEMS = 4;

type Draft = {
  id: string | null;
  /** Null for a graphic saved before the templates: it keeps its own look. */
  template: CreatorTemplate | null;
  kind: GraphicsBuilderKind;
  primary: string;
  secondary: string;
  perks: string[];
  items: string[];
  place: Placement;
  mediaUrl: string;
  imageUrl: string;
  sponsorText: string | null;
};
type Reply = { success: boolean; error?: string; presets?: OwnerGraphicsPreset[]; preset?: OwnerGraphicsPreset; theme?: OwnerGraphicsTheme | null; asset?: { url: string } };

function newDraft(template: CreatorTemplate): Draft {
  const info = TEMPLATE_INFO[template];
  return {
    id: null, template, kind: info.kind, primary: info.primary, secondary: info.secondary, perks: splitPerks(info.secondary), items: splitItems(info.secondary),
    place: placeGraphic(template, info.spots[0], "standard"), mediaUrl: "", imageUrl: "", sponsorText: null,
  };
}

const placeOf = ({ layoutMode, positionAnchor, xPercent, yPercent, widthPercent, heightPercent, zIndex }: OwnerGraphicsPresetMetadata): Placement => ({ layoutMode, positionAnchor, xPercent, yPercent, widthPercent, heightPercent, zIndex });

function savedDraft(preset: OwnerGraphicsPreset): Draft {
  const saved = decodeGraphicsPresetMetadata(preset);
  const secondary = saved.secondaryText ?? "";
  const items = splitItems(secondary);
  return { id: preset.id, template: saved.template ?? null, kind: saved.builderKind, primary: preset.content_primary, secondary, perks: splitPerks(secondary), items: items.length ? items : [""], place: placeOf(saved), mediaUrl: saved.mediaUrl ?? "", imageUrl: saved.imageUrl ?? "", sponsorText: saved.sponsorText ?? null };
}

const secondaryOf = (draft: Draft) => draft.template === "society" ? joinPerks(draft.perks) : draft.template === "handles" ? joinItems(draft.items) : draft.secondary;

function labelOf(preset: OwnerGraphicsPreset) {
  const saved = decodeGraphicsPresetMetadata(preset);
  if (saved.template) return TEMPLATE_INFO[saved.template].label;
  if (saved.layoutMode === "prompt_card") return "Prompt Reactor answer";
  return saved.builderKind === "SANCTUARY_VIDEO" ? "Roll-in video" : formatGraphicsTypeLabel(saved.builderKind as GraphicsPresetType);
}

const byNewest = (presets: OwnerGraphicsPreset[]) => [...presets].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
const isOn = (preset: OwnerGraphicsPreset) => preset.is_active_on_stream && !isGraphicsPresetExpired(preset);

async function request(path: string, method = "GET", body?: unknown): Promise<Reply> {
  const response = await fetch(`/api/owner/graphics/${path}`, { method, cache: "no-store", ...(body instanceof FormData ? { body } : body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const reply = await response.json().catch(() => ({ success: false })) as Reply;
  if (!response.ok || !reply.success) throw new Error(reply.error || "The studio could not reach the server. Try again.");
  return reply;
}

const messageOf = (error: unknown) => error instanceof Error ? error.message : "Something went wrong. Try again.";

function Pills<T extends string>({ label, options, value, grid, onChange }: { label: string; grid?: boolean; options: readonly { value: T; label: string; disabled?: boolean }[]; value: T | null; onChange: (value: T) => void }) {
  return <div className={styles.pills} data-grid={grid} role="group" aria-label={label}>{options.map((option) => <button key={option.value} type="button" aria-pressed={option.value === value} disabled={option.disabled} onClick={() => onChange(option.value)}>{option.label}</button>)}</div>;
}

function TextField({ label, value, max, rows, required, onChange }: { label: string; value: string; max: number; rows?: number; required?: boolean; onChange: (value: string) => void }) {
  const field = { value, maxLength: max, required, onChange: (event: { target: { value: string } }) => onChange(event.target.value) };
  return <label className={styles.field}><span>{label}<small>{value.length}/{max}</small></span>{rows ? <textarea rows={rows} {...field} /> : <input {...field} />}</label>;
}

function Slider({ label, value, min, max, unit = "%", onChange }: { label: string; value: number; min: number; max: number; unit?: string; onChange: (value: number) => void }) {
  return <label className={styles.slider}><span>{label}<small>{value}{unit}</small></span><input type="range" min={min} max={max} value={value} onChange={(event) => onChange(Number(event.target.value))} /></label>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className={styles.section}><h3>{title}</h3>{children}</section>;
}

export default function GraphicsSuitePrepClient() {
  const [draft, setDraft] = useState<Draft>(() => newDraft("nameplate"));
  const [durationMode, setDurationMode] = useState<DurationMode>("manual");
  const [customDuration, setCustomDuration] = useState(45);
  const [presets, setPresets] = useState<OwnerGraphicsPreset[]>([]);
  const [theme, setTheme] = useState<OwnerGraphicsTheme>(() => normalizeGraphicsTheme(null));
  const [shape, setShape] = useState<StageShape>("wide");
  const [guides, setGuides] = useState(true);
  const [covering, setCovering] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);

  const { template, place } = draft;
  const info = template ? TEMPLATE_INFO[template] : null;
  const isVideo = !template && (draft.kind === "SANCTUARY_VIDEO" || place.layoutMode === "sanctuary_video");
  const isPromptCard = place.layoutMode === "prompt_card";
  const help = template || draft.kind === "SANCTUARY_VIDEO" ? { primary: "Video title", secondary: "Notes" } : getGraphicsTypeHelp(draft.kind);
  const seconds = durationMode === "manual" ? 0 : durationMode === "custom" ? Math.max(1, Math.min(3600, Math.trunc(customDuration) || 1)) : Number(durationMode);
  const pills = findPlacement(template, place);
  const sizeForMove: Size = pills?.size ?? "standard";
  const update = (part: Partial<Draft>) => setDraft((current) => ({ ...current, ...part }));
  const movePlace = (part: Partial<Placement>) => setDraft((current) => ({ ...current, place: { ...current.place, ...part } }));
  const setSpot = (spot: Spot, size: Size) => update({ place: placeGraphic(template, spot, size) });

  const graphic = useMemo(() => ({
    ...createGraphicsPreviewModel({ type: draft.kind, primaryText: draft.primary || " ", secondaryText: secondaryOf(draft), ...draft.place, mediaUrl: draft.mediaUrl, imageUrl: draft.imageUrl, template: draft.template }),
    sponsorText: draft.sponsorText,
  }), [draft]);

  const load = useCallback(async () => {
    setError("");
    try {
      const [saved, look] = await Promise.all([request("presets"), request("theme")]);
      setPresets(byNewest(saved.presets ?? []));
      setTheme(normalizeGraphicsTheme(look.theme));
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { const timer = window.setTimeout(() => void load(), 0); return () => window.clearTimeout(timer); }, [load]);

  // The Cockpit, or a timer, can take a graphic off while this page is in the background.
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") void request("presets").then((saved) => setPresets(byNewest(saved.presets ?? []))).catch(() => {}); };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, []);

  /** Runs one action at a time, and says how it went. */
  async function act(name: string, work: () => Promise<string>) {
    setBusy(name);
    setError("");
    setNotice("");
    try { setNotice(await work()); } catch (failure) { setError(messageOf(failure)); } finally { setBusy(""); }
  }

  function start(next: Draft) {
    setDraft(next);
    setError("");
    setNotice("");
  }

  function edit(preset: OwnerGraphicsPreset) {
    start(savedDraft(preset));
    const saved = String(preset.duration_seconds);
    setDurationMode(preset.duration_seconds <= 0 ? "manual" : saved === "15" || saved === "30" ? saved : "custom");
    if (preset.duration_seconds > 0) setCustomDuration(preset.duration_seconds);
    formRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }

  const replace = (preset: OwnerGraphicsPreset) => setPresets((current) => byNewest([preset, ...current.filter((item) => item.id !== preset.id)]));

  async function save(show: boolean) {
    await act(show ? "show" : "save", async () => {
      const reply = await request("presets", draft.id ? "PATCH" : "POST", {
        ...(draft.id ? { id: draft.id } : {}), type: draft.kind, template, contentPrimary: draft.primary, contentSecondary: secondaryOf(draft), durationSeconds: seconds, ...place, mediaUrl: draft.mediaUrl, imageUrl: draft.imageUrl,
      });
      if (!reply.preset) throw new Error("The graphic was not saved. Try again.");
      const saved = reply.preset;
      replace(saved);
      update({ id: saved.id });
      if (!show) return isOn(saved) ? "Saved. Viewers will see the change within about 5 seconds." : "Saved to your catalog.";
      try {
        const shown = await request("presets", "PATCH", { id: saved.id, isActiveOnStream: true });
        if (shown.preset) replace(shown.preset);
      } catch (failure) {
        throw new Error(`It is saved, but it is not on your stream: ${messageOf(failure)}`);
      }
      return "Saved and on your stream. If you are not live yet, it will be there when you go live.";
    });
  }

  const toggle = (preset: OwnerGraphicsPreset) => act(preset.id, async () => {
    const reply = await request("presets", "PATCH", { id: preset.id, isActiveOnStream: !isOn(preset) });
    if (reply.preset) replace(reply.preset);
    return isOn(preset) ? `“${preset.content_primary}” is off your stream.` : `“${preset.content_primary}” is on your stream.`;
  });

  function remove(preset: OwnerGraphicsPreset) {
    if (!window.confirm(`Delete “${preset.content_primary}” from your catalog? This can't be undone.`)) return;
    void act(preset.id, async () => {
      await request("presets", "DELETE", { id: preset.id });
      setPresets((current) => current.filter((item) => item.id !== preset.id));
      if (draft.id === preset.id) setDraft(newDraft("nameplate"));
      return `“${preset.content_primary}” is deleted.`;
    });
  }

  const upload = (file: File | undefined) => {
    if (!file) return;
    const video = file.type.startsWith("video/");
    void act("upload", async () => {
      const body = new FormData();
      body.append("slot", video ? "roll-in-video" : template === "slate" ? "custom-graphic" : "logo");
      body.append("file", file);
      const url = (await request("assets", "POST", body)).asset?.url;
      if (!url) throw new Error("The file was not uploaded. Try again.");
      // One background at a time: a picture replaces a video and the other way round.
      update(video ? { mediaUrl: url, ...(template ? { imageUrl: "" } : {}) } : { imageUrl: url, ...(template ? { mediaUrl: "" } : {}) });
      return "Uploaded. Save the graphic to keep it.";
    });
  };

  const saveTheme = (reset: boolean) => act("theme", async () => {
    const look = reset ? { ...OWNER_GRAPHICS_DEFAULT_THEME, custom_logo_url: "" } : theme;
    const reply = await request("theme", "PATCH", { cornerRadiusPx: look.corner_radius_px, paddingPx: look.padding_px, backgroundOpacityPercent: look.background_opacity_percent, placementAnchor: look.placement_anchor, customLogoUrl: look.custom_logo_url ?? "" });
    setTheme(normalizeGraphicsTheme(reply.theme));
    return reset ? "Older graphics are back to their standard style." : "Style saved for your older graphics.";
  });

  /* Dragging on the wide stage sets the same numbers as Advanced positioning. Coordinates are the stage window's own. */
  const at = (event: PointerEvent<HTMLDivElement>) => {
    const box = surfaceRef.current?.getBoundingClientRect();
    return box ? { x: ((event.clientX - box.left) / box.width) * 100, y: ((event.clientY - box.top) / box.height) * 100 } : null;
  };
  const drag = {
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
      const point = at(event);
      if (!point || isPromptCard || place.positionAnchor === "FULLSCREEN" || shape !== "wide") return;
      dragRef.current = { x: point.x - place.xPercent, y: point.y - place.yPercent };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      const from = dragRef.current;
      const point = from && at(event);
      if (!from || !point) return;
      movePlace({ xPercent: Math.max(0, Math.min(100 - place.widthPercent, Math.round(point.x - from.x))), yPercent: Math.max(0, Math.min(100 - place.heightPercent, Math.round(point.y - from.y))) });
    },
    onPointerUp: () => { dragRef.current = null; },
  };

  const ready = Boolean(draft.primary.trim()) && !(draft.kind === "SANCTUARY_VIDEO" && !draft.mediaUrl.trim());
  const working = Boolean(busy);
  const slate = template === "slate";

  return (
    <div className={styles.root}>
      <section className={styles.section}>
        <h2 className="font-headline">What do you want on screen?</h2>
        <div className={styles.templates} role="group" aria-label="Templates">
          {CREATOR_TEMPLATES.map((entry) => {
            const Icon = TEMPLATE_ICONS[entry];
            return <button key={entry} type="button" aria-pressed={template === entry} onClick={() => { start(newDraft(entry)); setDurationMode("manual"); }}><Icon aria-hidden="true" /><b>{TEMPLATE_INFO[entry].label}</b><small>{TEMPLATE_INFO[entry].about}</small></button>;
          })}
        </div>
      </section>

      <div className={styles.stageColumn}>
        <section className={styles.section}>
          <div className={styles.stageHead}>
            <h3>Live stage preview</h3>
            <div className={styles.shapes} role="group" aria-label="Preview shape">
              <button type="button" aria-pressed={shape === "wide"} onClick={() => setShape("wide")}><Monitor aria-hidden="true" />16:9</button>
              <button type="button" aria-pressed={shape === "tall"} onClick={() => setShape("tall")}><Smartphone aria-hidden="true" />9:16</button>
            </div>
            <label className={styles.check}><input type="checkbox" checked={guides} onChange={(event) => setGuides(event.target.checked)} />Safe zones</label>
          </div>
          <StagePreview graphic={graphic} theme={theme} shape={shape} guides={guides} surfaceRef={surfaceRef} drag={drag} onCovering={setCovering} />
          <p className={styles.hint} data-warn={covering} role="status">{covering
            ? "This covers the face area. Pick a placement below, or a smaller size."
            : shape === "tall" ? "How viewers see it on a phone. Phones place it for you, above the live chat." : place.positionAnchor === "FULLSCREEN" ? "This fills the whole picture." : "How viewers see it on a computer. Drag it to move it by hand."}</p>
        </section>
      </div>

      <form ref={formRef} className={styles.form} onSubmit={(event: FormEvent) => { event.preventDefault(); void save(false); }}>
        {draft.id ? <div className={styles.editing}><p>Editing <b>{draft.primary || "this graphic"}</b>{template || isPromptCard ? "" : ". It keeps its original look."}</p><button type="button" className={styles.quiet} onClick={() => start(newDraft("nameplate"))}><X aria-hidden="true" />Stop editing</button></div> : null}

        <Section title="Words">
          {slate ? <Pills label="Slate" value={SLATES.find((entry) => entry.primary === draft.primary)?.primary ?? null} options={SLATES.map((entry) => ({ value: entry.primary, label: entry.primary }))} onChange={(value) => update(SLATES.find((entry) => entry.primary === value) ?? {})} /> : null}
          <TextField label={info?.primaryLabel ?? help.primary} value={draft.primary} max={info?.primaryMax ?? 180} rows={template === "topic" || isPromptCard ? 2 : undefined} required onChange={(primary) => update({ primary })} />
          {template === "society" ? <>
            {SOCIETY_LEVELS.map((level, index) => <TextField key={level} label={level} value={draft.perks[index]} max={60} onChange={(value) => update({ perks: draft.perks.map((perk, at) => at === index ? value : perk) })} />)}
            <p className={styles.hint}>Check these match the perks on your Society page.</p>
          </> : template === "handles" ? <>
            {draft.items.map((item, index) => <div key={index} className={styles.item}>
              <TextField label={`Scrolling text ${index + 1}`} value={item} max={56} onChange={(value) => update({ items: draft.items.map((entry, at) => at === index ? value : entry) })} />
              {draft.items.length > 1 ? <button type="button" className={styles.icon} aria-label={`Remove scrolling text ${index + 1}`} onClick={() => update({ items: draft.items.filter((_, at) => at !== index) })}><X aria-hidden="true" /></button> : null}
            </div>)}
            {draft.items.length < MAX_ITEMS ? <button type="button" className={styles.quiet} onClick={() => update({ items: [...draft.items, ""] })}><Plus aria-hidden="true" />Add another</button> : null}
          </> : <TextField label={info?.secondaryLabel ?? help.secondary} value={draft.secondary} max={info?.secondaryMax ?? 260} rows={template ? undefined : 2} onChange={(secondary) => update({ secondary })} />}
        </Section>

        {isPromptCard ? null : <Section title="Placement">
          {isVideo ? <p className={styles.hint}>A roll-in video fills the whole picture.</p> : <>
            <Pills grid label="Where it goes" value={pills?.spot ?? null} options={SPOTS.map((spot) => ({ value: spot, label: SPOT_LABELS[spot], disabled: Boolean(info && !info.spots.includes(spot)) }))} onChange={(spot) => setSpot(spot, sizeForMove)} />
            <Pills label="Size" value={pills?.size ?? null} options={SIZES.map((size) => ({ value: size, label: SIZE_LABELS[size] }))} onChange={(size) => setSpot(pills?.spot ?? info?.spots[0] ?? "bottom_left", size)} />
            <p className={styles.hint}>{pills ? pills.spot === "full" ? "Fills the whole picture, camera included." : "Stays clear of the face area and the live chat." : "Placed by hand. Pick a placement to snap it back to a clear spot."}</p>
          </>}
          <details className={styles.more}>
            <summary>Advanced positioning</summary>
            {template ? null : <div className={styles.pair}>
              <label className={styles.field}><span>Layout</span><select value={place.layoutMode} onChange={(event) => movePlace({ layoutMode: event.target.value as GraphicLayoutMode })}>{CLASSIC_LAYOUTS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
              <label className={styles.field}><span>Anchor</span><select value={place.positionAnchor} onChange={(event) => movePlace({ positionAnchor: event.target.value as GraphicPositionAnchor })}>{ANCHORS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            </div>}
            <div className={styles.pair}>
              <Slider label="From the left" value={place.xPercent} min={0} max={95} onChange={(xPercent) => movePlace({ xPercent })} />
              <Slider label="From the top" value={place.yPercent} min={0} max={95} onChange={(yPercent) => movePlace({ yPercent })} />
              <Slider label="Width" value={place.widthPercent} min={5} max={100} onChange={(widthPercent) => movePlace({ widthPercent })} />
              <Slider label="Height" value={place.heightPercent} min={5} max={100} onChange={(heightPercent) => movePlace({ heightPercent })} />
              <Slider label="Layer" value={place.zIndex} min={0} max={99} unit="" onChange={(zIndex) => movePlace({ zIndex })} />
            </div>
          </details>
        </Section>}

        <Section title="Time on screen">
          <Pills label="Time on screen" value={durationMode} options={DURATIONS} onChange={setDurationMode} />
          {durationMode === "custom" ? <label className={styles.field}><span>Seconds</span><input type="number" min={1} max={3600} value={customDuration} onChange={(event) => setCustomDuration(Number.parseInt(event.target.value, 10) || 1)} /></label> : null}
        </Section>

        {template === "handles" || isPromptCard ? null : <details className={styles.more} open={isVideo || undefined}>
          <summary>{slate ? "Background picture or video (optional)" : isVideo ? "Video" : "Your own logo (optional)"}</summary>
          <label className={styles.upload}><input type="file" accept={isVideo ? "video/mp4,video/webm" : slate ? "image/png,image/jpeg,image/webp,video/mp4,video/webm" : "image/png,image/jpeg,image/webp"} disabled={working} onChange={(event) => { upload(event.target.files?.[0]); event.target.value = ""; }} />{busy === "upload" ? <Loader2 className={styles.spin} aria-hidden="true" /> : <Upload aria-hidden="true" />}{busy === "upload" ? "Uploading…" : "Upload a file"}</label>
          {isVideo ? null : <label className={styles.field}><span>Picture link</span><input value={draft.imageUrl} placeholder="https://" onChange={(event) => update({ imageUrl: event.target.value })} /></label>}
          {isVideo || slate ? <label className={styles.field}><span>Video link</span><input value={draft.mediaUrl} placeholder="https://" onChange={(event) => update({ mediaUrl: event.target.value })} /></label> : null}
        </details>}

        {error ? <p className={styles.problem} role="alert">{error}</p> : null}
        {notice ? <p className={styles.notice} role="status">{notice}</p> : null}
        <div className={styles.actions}>
          <button type="submit" className={styles.primary} disabled={working || !ready}>{busy === "save" ? <Loader2 className={styles.spin} aria-hidden="true" /> : <Save aria-hidden="true" />}{draft.id ? "Save changes" : "Save to Studio"}</button>
          <button type="button" className={styles.secondary} disabled={working || !ready} onClick={() => void save(true)}>{busy === "show" ? <Loader2 className={styles.spin} aria-hidden="true" /> : <Radio aria-hidden="true" />}Save and show live</button>
        </div>
      </form>

      <section className={`${styles.section} ${styles.catalog}`} aria-labelledby="catalog-title">
        <div className={styles.stageHead}><h3 id="catalog-title">Master Graphics Catalog</h3><small>{presets.length} saved</small></div>
        {loading ? <p className={styles.empty} role="status">Loading your graphics…</p> : presets.length ? <ul>{presets.map((preset) => {
          const saved = decodeGraphicsPresetMetadata(preset);
          const on = isOn(preset);
          return <li key={preset.id} data-current={draft.id === preset.id}>
            <div><b>{preset.content_primary}</b><p>{labelOf(preset)}{preset.duration_seconds > 0 ? `, ${preset.duration_seconds} sec` : ""}{saved.secondaryText ? `. ${saved.secondaryText}` : ""}</p>{on ? <em>On your stream</em> : null}</div>
            <button type="button" className={styles.secondary} disabled={working} onClick={() => void toggle(preset)} aria-label={`${on ? "Take off" : "Show"} ${preset.content_primary}`}>{on ? "Take off" : "Show"}</button>
            <button type="button" className={styles.icon} disabled={working} onClick={() => edit(preset)} aria-label={`Edit ${preset.content_primary}`} title="Edit"><Pencil aria-hidden="true" /></button>
            <button type="button" className={styles.icon} disabled={working} onClick={() => remove(preset)} aria-label={`Delete ${preset.content_primary}`} title="Delete">{busy === preset.id ? <Loader2 className={styles.spin} aria-hidden="true" /> : <Trash2 aria-hidden="true" />}</button>
          </li>;
        })}</ul> : <p className={styles.empty}>Nothing saved yet. Pick a template and save it to start your catalog.</p>}
        <details className={styles.more}>
          <summary>Style for older graphics</summary>
          <p className={styles.hint}>For graphics saved before these templates. The new templates have their own SIR. look.</p>
          <Slider label="Background strength" value={theme.background_opacity_percent} min={0} max={100} onChange={(value) => setTheme({ ...theme, background_opacity_percent: value })} />
          <Slider label="Space around the words" value={theme.padding_px} min={4} max={64} unit="px" onChange={(value) => setTheme({ ...theme, padding_px: value })} />
          <div className={styles.actions}><button type="button" className={styles.secondary} disabled={working} onClick={() => void saveTheme(false)}>Save style</button><button type="button" className={styles.quiet} disabled={working} onClick={() => void saveTheme(true)}><RotateCcw aria-hidden="true" />Reset</button></div>
        </details>
      </section>
    </div>
  );
}
