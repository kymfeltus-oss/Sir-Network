"use client";

import { useState } from "react";
import GraphicsSuitePrepClient from "./GraphicsSuitePrepClient";
import PromptReactor from "./PromptReactor";
import styles from "./PromptReactor.module.css";

const TABS = [{ id: "build", label: "Build Graphics" }, { id: "reactor", label: "Prompt Reactor" }] as const;

/** Both tabs stay on the page once opened, so switching never loses unsaved work. */
export default function GraphicsStudioTabs() {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("build");
  const [opened, setOpened] = useState(false);
  return (
    <>
      <div className={styles.tabs} role="group" aria-label="Graphics Studio sections">
        {TABS.map(({ id, label }) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => { setTab(id); if (id === "reactor") setOpened(true); }}>{label}</button>)}
      </div>
      <div hidden={tab !== "build"}><GraphicsSuitePrepClient /></div>
      {opened ? <div hidden={tab !== "reactor"}><PromptReactor active={tab === "reactor"} /></div> : null}
    </>
  );
}
