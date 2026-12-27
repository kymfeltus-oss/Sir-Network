import { currentUser, type UserRow } from "@/lib/auth";

export type OwnerAuth =
  | { ok: true; user: UserRow }
  | { ok: false; status: 401; message: string }
  | { ok: false; status: 403; message: string; user: UserRow };

export async function requireOwner(request: Request): Promise<OwnerAuth> {
  const user = await currentUser(request);
  if (!user) return { ok: false, status: 401, message: "Sign in required." };
  const role = String(user.role || "").toLowerCase();
  if (!Boolean(user.admin) && !["admin", "owner", "producer"].includes(role)) {
    return { ok: false, status: 403, message: "Production access is not authorized for this account.", user };
  }
  return { ok: true, user };
}

/** The owner alone. requireOwner also lets administrators and producers in. */
export const isOwnerAccount = (user: UserRow) => String(user.role || "").toLowerCase() === "owner";

export function ownerResponse(auth: OwnerAuth) {
  if (auth.ok) return Response.json({ error: "Owner authorization response requested for an authorized user." }, { status: 500 });
  return Response.json({ error: auth.message }, { status: auth.status });
}
