import Link from "next/link";
import { MonitorPlay } from "lucide-react";
import GraphicsSuitePrepClient from "@/components/owner/GraphicsSuitePrepClient";
import AdminShell from "@/app/admin/AdminShell";

export const dynamic = "force-dynamic";

export default function GraphicsPage() {
  return <AdminShell active="graphics"><header className="rounded-[6px] border border-white/10 bg-[#050814]/94 px-3 py-3 shadow-[0_0_28px_rgba(0,168,255,0.08)] sm:px-4"><div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between"><div className="min-w-0"><h1 className="font-headline text-[1.45rem] uppercase leading-none tracking-[0.02em] sm:text-3xl lg:text-4xl"><span className="text-[#00a8ff]">BROADCAST GRAPHICS</span>{" "}<span className="text-[#ff2faf]">DATA PLANE</span></h1><p className="mt-1 max-w-4xl font-ui text-[0.56rem] font-semibold uppercase tracking-[0.12em] text-white/72 sm:text-[0.68rem]">Prepare lower thirds / scripture / offering / ticker / slate graphics before the cockpit takes them live</p></div><Link href="/owner/cockpit" className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-md bg-[#096bff] px-4 font-ui text-xs uppercase tracking-[0.12em] text-white"><MonitorPlay className="h-4 w-4" />Open Cockpit</Link></div></header><div className="mt-2"><GraphicsSuitePrepClient /></div></AdminShell>;
}
