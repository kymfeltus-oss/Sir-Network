import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/live/auth";

export const dynamic = "force-dynamic";

export default async function OwnerLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const incoming = await headers();
  const request = new Request("http://sir-network.internal/owner", { headers: incoming });
  const auth = await requireOwner(request);
  if (!auth.ok) redirect("/account?mode=login&returnTo=%2Fowner%2Fcockpit");
  return children;
}
