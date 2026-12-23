"use client";

import { useState } from "react";
import GraphicsSuitePrepClient from "./GraphicsSuitePrepClient";
import MotionStudio from "./MotionStudio";
import PromptReactor from "./PromptReactor";
import styles from "./PromptReactor.module.css";

const TABS = [{ id: "build", label: "Build Graphics" }, { id: "motion", label: "Show Motion" }, { id: "reactor", label: "Prompt Reactor" }] as const;

/** Every tab stays on the page once opened, so switching never loses unsaved work. */
export default function GraphicsStudioTabs() {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("build");
  const [opened, setOpened] = useState<string[]>([]);
  return (
    <>
      <div className={styles.tabs} role="group" aria-label="Graphics Studio sections">
        {TABS.map(({ id, label }) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => { setTab(id); setOpened((current) => current.includes(id) ? current : [...current, id]); }}>{label}</button>)}
      </div>
      <div hidden={tab !== "build"}><GraphicsSuitePrepClient /></div>
      {opened.includes("motion") ? <div hidden={tab !== "motion"}><MotionStudio active={tab === "motion"} /></div> : null}
      {opened.includes("reactor") ? <div hidden={tab !== "reactor"}><PromptReactor active={tab === "reactor"} /></div> : null}
    </>
  );
}
