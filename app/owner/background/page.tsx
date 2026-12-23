import AdminShell from "@/app/admin/AdminShell";
import OwnerBackgroundClient from "@/components/owner/OwnerBackgroundClient";

export const dynamic = "force-dynamic";

export default function OwnerBackgroundPage() { return <AdminShell active="background"><OwnerBackgroundClient /></AdminShell>; }
