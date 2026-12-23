import ProductionCockpitClient from "@/components/owner/ProductionCockpitClient";
import LiveGoalCockpit from "@/components/owner/LiveGoalCockpit";
import OwnerLiveOperations from "@/components/owner/OwnerLiveOperations";
import LiveMonetizationPanel from "@/components/owner/LiveMonetizationPanel";
import BusinessAnalyticsPanel from "@/components/owner/BusinessAnalyticsPanel";
import AutomatedSocialCycle from "../AutomatedSocialCycle";
import type { Metadata } from "next";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Production Cockpit",
  description: "Production Cockpit",
};

export default function CockpitPage() {
  return (
    <>
      <ProductionCockpitClient lead={<LiveGoalCockpit />} />
      <div className="bg-[#020203] px-2 pb-8 pt-2 sm:px-4">
        <div className="mx-auto w-full max-w-[112rem]">
          <OwnerLiveOperations />
          <div className="mt-4">
            <LiveMonetizationPanel />
          </div>
          <div className="mt-4">
            <BusinessAnalyticsPanel />
          </div>
          <div className="mt-4">
            <AutomatedSocialCycle />
          </div>
        </div>
      </div>
    </>
  );
}
