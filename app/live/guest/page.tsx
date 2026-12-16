import { Suspense } from "react";
import GuestJoinClient from "./GuestJoinClient";

export const dynamic = "force-dynamic";

export default function GuestPage() {
  return (
    <Suspense fallback={<main className="grid min-h-dvh place-items-center bg-[#090a0e] px-5 text-white"><p className="font-body text-sm text-white/60">Loading guest invite…</p></main>}>
      <GuestJoinClient />
    </Suspense>
  );
}
