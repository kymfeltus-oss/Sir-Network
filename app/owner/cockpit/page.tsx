import ProductionCockpitClient from "@/components/owner/ProductionCockpitClient";
import OwnerLiveOperations from "@/components/owner/OwnerLiveOperations";

export const dynamic = "force-dynamic";

export default function CockpitPage() {
  return (
    <>
      <ProductionCockpitClient />
      <div className="bg-[#020203] px-2 pb-8 pt-2 sm:px-4">
        <div className="mx-auto w-full max-w-[112rem]">
          <OwnerLiveOperations />
        </div>
      </div>
    </>
  );
}
