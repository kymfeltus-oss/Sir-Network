import AdminShell from "@/app/admin/AdminShell";
import OwnerCountdownControlClient from "@/components/owner/OwnerCountdownControlClient";

export const dynamic = "force-dynamic";

export default function CountdownPage() { return <AdminShell active="countdown"><OwnerCountdownControlClient /></AdminShell>; }
