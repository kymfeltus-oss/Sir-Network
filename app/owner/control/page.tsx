import AdminShell from "@/app/admin/AdminShell";
import LiveAlertsControl from "@/components/owner/LiveAlertsControl";
import OwnerControlClient from "@/components/owner/OwnerControlClient";
import OwnerLiveOperations from "@/components/owner/OwnerLiveOperations";

export const dynamic = "force-dynamic";

export default function ControlPage() {
  return (
    <AdminShell active="broadcast">
      <OwnerControlClient />
      <div className="mt-6">
        <div id="live-alerts"><LiveAlertsControl /></div>
        <OwnerLiveOperations />
      </div>
    </AdminShell>
  );
}
