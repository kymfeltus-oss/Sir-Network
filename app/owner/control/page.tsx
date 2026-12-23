import LiveAlertsControl from "@/components/owner/LiveAlertsControl";
import OwnerControlClient from "@/components/owner/OwnerControlClient";
import OwnerLiveOperations from "@/components/owner/OwnerLiveOperations";

export const dynamic = "force-dynamic";

export default function ControlPage() {
  return (
    <>
      <OwnerControlClient />
      <div className="bg-black px-3 pb-8 pt-2 sm:px-6">
        <div className="mx-auto w-full max-w-[112rem]">
          <LiveAlertsControl />
          <OwnerLiveOperations />
        </div>
      </div>
    </>
  );
}
