import AdminShell from "@/app/admin/AdminShell";
import ProductionCockpitClient from "@/components/owner/ProductionCockpitClient";
import OwnerLiveOperations from "@/components/owner/OwnerLiveOperations";
import LiveMonetizationPanel from "@/components/owner/LiveMonetizationPanel";
import StreetCommitteeDesk from "@/components/owner/StreetCommitteeDesk";
import BusinessAnalyticsPanel from "@/components/owner/BusinessAnalyticsPanel";
import ExecutiveProfileLink from "../ExecutiveProfileLink";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { currentUser } from "@/lib/auth";
import { isPlatformAdmin } from "@/lib/platform-admin";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Production Dashboard",
  description: "Production Dashboard",
};

export default async function CockpitPage() {
  const user = await currentUser(new Request("http://sir-network.internal/owner/cockpit", { headers: new Headers(await headers()) })).catch(() => null);
  return (
    <AdminShell active="cockpit">
      <ProductionCockpitClient>
        <ExecutiveProfileLink />
        <div id="live-operations"><OwnerLiveOperations /></div>
        {isPlatformAdmin(user) ? <StreetCommitteeDesk /> : null}
        <div id="earnings"><LiveMonetizationPanel /></div>
        <BusinessAnalyticsPanel />
      </ProductionCockpitClient>
    </AdminShell>
  );
}
