import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/live/auth";
import OwnerAccessDenied from "./OwnerAccessDenied";

export const dynamic = "force-dynamic";

export default async function OwnerLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const incoming = await headers();
  const request = new Request("http://sir-network.internal/owner", { headers: incoming });
  const auth = await requireOwner(request);
  // Signed in, but not a production account: say so instead of bouncing back to a sign-in form that looks like nothing happened.
  if (!auth.ok && auth.status === 403) return <OwnerAccessDenied handle={auth.user.handle} />;
  if (!auth.ok) redirect("/account?mode=login&returnTo=%2Fowner%2Fcockpit");
  return children;
}
