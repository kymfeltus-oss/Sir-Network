import AdminShell from "@/app/admin/AdminShell";
import ProductionCockpitClient from "@/components/owner/ProductionCockpitClient";
import OwnerLiveOperations from "@/components/owner/OwnerLiveOperations";
import LiveMonetizationPanel from "@/components/owner/LiveMonetizationPanel";
import StreetCommitteeDesk from "@/components/owner/StreetCommitteeDesk";
import BusinessAnalyticsPanel from "@/components/owner/BusinessAnalyticsPanel";
import ExecutiveProfileLink from "../ExecutiveProfileLink";
import type { Metadata } from "next";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Production Dashboard",
  description: "Production Dashboard",
};

export default function CockpitPage() {
  return (
    <AdminShell active="cockpit">
      <ProductionCockpitClient>
        <ExecutiveProfileLink />
        <div id="live-operations"><OwnerLiveOperations /></div>
        <StreetCommitteeDesk />
        <div id="earnings"><LiveMonetizationPanel /></div>
        <BusinessAnalyticsPanel />
      </ProductionCockpitClient>
    </AdminShell>
  );
}
