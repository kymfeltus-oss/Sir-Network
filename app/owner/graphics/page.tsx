import Link from "next/link";
import { MonitorPlay } from "lucide-react";
import GraphicsStudioTabs from "@/components/owner/GraphicsStudioTabs";
import AdminShell from "@/app/admin/AdminShell";

export const dynamic = "force-dynamic";

export default function GraphicsPage() {
  return <AdminShell active="graphics"><header className="flex flex-col gap-4 rounded-xl border border-[#d4af37]/30 bg-[#09090b] px-4 py-4 sm:px-5 md:flex-row md:items-center md:justify-between"><div className="min-w-0"><h1 className="font-headline text-3xl leading-tight text-[#f3dfa9] lg:text-4xl">Creator Studio</h1><p className="mt-1 text-[15px] text-[#c4c0b8]">Make the graphics for your SIR. NETWORK lives and put them on your stream.</p></div><Link href="/owner/cockpit" className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full border border-[#d4af37] px-5 text-[15px] font-bold text-[#f3dfa9]"><MonitorPlay className="h-4 w-4" aria-hidden="true" />Open Cockpit</Link></header><div className="mt-2"><GraphicsStudioTabs /></div></AdminShell>;
}
