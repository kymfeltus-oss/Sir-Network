"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSirSession } from "../_sir/session";
import { SiteHeader } from "../_sir/SiteShell";
import styles from "./Owner.module.css";

const productionLinks: Array<[string, string]> = [
  ["/owner/cockpit", "Cockpit"],
  ["/owner/control", "Control"],
  ["/owner/publish/camera", "Camera"],
  ["/owner/graphics", "Graphics"],
  ["/owner/countdown", "Countdown"],
  ["/live", "Viewer"]
];

/** The original paper-district header used by the Creator Production cockpit, with the production routes. */
export default function ProductionHeader() {
  const session = useSirSession();
  const pathname = usePathname();
  return (
    <SiteHeader session={session} returnTo={pathname || "/owner/cockpit"} tone="light">
      <nav className={styles.nav} aria-label="Production navigation">
        {productionLinks.map(([href, label]) => <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined}>{label}</Link>)}
      </nav>
    </SiteHeader>
  );
}
