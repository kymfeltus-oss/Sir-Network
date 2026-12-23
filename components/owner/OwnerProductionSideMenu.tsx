"use client";

import Link from "next/link";
import { ChartNoAxesCombined, Compass, MonitorDot, MonitorPlay, Palette, Play, Radio, ShieldCheck, Timer, Wallpaper } from "lucide-react";
import LogoutButton from "@/app/_sir/LogoutButton";

const PRODUCTION_NAV_ITEMS = [
  {
    id: "discover",
    label: "Discover",
    eyebrow: "Back to the site",
    href: "/",
    icon: Compass,
  },
  {
    id: "admin",
    label: "Admin",
    eyebrow: "Network workspace",
    href: "/admin",
    icon: ShieldCheck,
  },
  {
    id: "analytics",
    label: "Analytics",
    eyebrow: "Audience and revenue",
    href: "/analytics",
    icon: ChartNoAxesCombined,
  },
  {
    id: "cockpit",
    label: "Cockpit",
    eyebrow: "Execution deck",
    href: "/owner/cockpit",
    icon: MonitorDot,
  },
  {
    id: "graphics",
    label: "Graphics",
    eyebrow: "Build suite",
    href: "/owner/graphics",
    icon: Palette,
  },
  {
    id: "broadcast",
    label: "Broadcast",
    eyebrow: "Go-live control",
    href: "/owner/control",
    icon: Radio,
  },
  {
    id: "countdown",
    label: "Countdown",
    eyebrow: "Schedule",
    href: "/owner/countdown",
    icon: Timer,
  },
  {
    id: "background",
    label: "Background",
    eyebrow: "Studio setup",
    href: "/owner/background",
    icon: Wallpaper,
  },
  {
    id: "camera",
    label: "Camera",
    eyebrow: "Publisher",
    href: "/owner/publish/camera",
    icon: Play,
  },
  {
    id: "viewer",
    label: "Viewer",
    eyebrow: "Live room",
    href: "/live",
    icon: MonitorPlay,
  },
] as const;

type OwnerProductionSideMenuProps = {
  active: Exclude<(typeof PRODUCTION_NAV_ITEMS)[number]["id"], "discover">;
};

export default function OwnerProductionSideMenu({ active }: OwnerProductionSideMenuProps) {
  return (
    <nav
      aria-label="Admin and Production navigation"
      className="sticky top-2 z-30 min-w-0 shrink-0 rounded-[6px] border border-white/10 bg-[#050814]/96 p-2 shadow-[0_0_28px_rgba(0,168,255,0.08)] backdrop-blur-md xl:static xl:top-auto xl:h-[calc(100dvh-1rem)] xl:w-48"
    >
      <div className="flex items-center justify-between gap-3 border-b border-white/10 px-2 pb-2 xl:block xl:pb-3">
        <div>
          <p className="font-ui text-[0.54rem] font-black uppercase tracking-[0.16em] text-[#00a8ff]">
            Admin / Production
          </p>
          <p className="mt-1 font-headline text-lg uppercase leading-none text-white">
            Menu
          </p>
        </div>
        <span className="font-ui text-[0.54rem] font-black uppercase tracking-[0.14em] text-white/45 xl:hidden">
          Swipe
        </span>
      </div>

      <div className="flex gap-2 overflow-x-auto py-1 [scrollbar-width:none] xl:mt-3 xl:flex-col xl:overflow-visible">
        {PRODUCTION_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = item.id === active;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive ? "page" : undefined}
              className={`group flex min-h-12 min-w-[8.75rem] items-center gap-2 rounded-md border px-2.5 py-2 transition xl:min-w-0 ${
                isActive
                  ? "border-[#00a8ff]/55 bg-[#00a8ff]/12 text-white shadow-[0_0_18px_rgba(0,168,255,0.18)]"
                  : "border-white/8 bg-black/24 text-white/70 hover:border-[#00a8ff]/35 hover:bg-[#00a8ff]/8 hover:text-white"
              }`}
            >
              <span
                className={`grid h-8 w-8 shrink-0 place-items-center rounded border ${
                  isActive
                    ? "border-[#00a8ff]/55 bg-[#00a8ff]/15 text-[#00a8ff]"
                    : "border-white/10 bg-white/[0.03] text-white/55 group-hover:text-[#00a8ff]"
                }`}
              >
                <Icon className="h-4 w-4" />
              </span>
              <span className="min-w-0">
                  <span className="block truncate font-ui text-[0.65rem] font-black uppercase tracking-[0.1em]">
                  {item.label}
                </span>
                <span className="mt-0.5 block truncate font-body text-[0.56rem] text-white/45">
                  {item.eyebrow}
                </span>
              </span>
            </Link>
          );
        })}
      </div>
      <div className="mt-2 border-t border-white/10 pt-2 xl:mt-4">
        <LogoutButton />
      </div>
    </nav>
  );
}
