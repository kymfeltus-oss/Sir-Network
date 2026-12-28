import { headers } from "next/headers";
import Link from "next/link";
import { currentUser } from "@/lib/auth";
import { executiveIdentity } from "@/lib/executive/identity";
import styles from "./ExecutiveProfileLink.module.css";

/** Sir William's way to his profile editor. Nobody else who may open the cockpit sees it. */
export default async function ExecutiveProfileLink() {
  const user = await currentUser(new Request("http://sir-network.internal/owner/cockpit", { headers: new Headers(await headers()) })).catch(() => null);
  const identity = user ? await executiveIdentity(Number(user.id)).catch(() => null) : null;
  if (identity?.slug !== "sir-william") return null;
  return <section className={styles.card}><div><span>Executive profile</span><p>Your portrait, signature, greeting and Sir’s Picks.</p></div><Link href="/executive-profile">Edit my profile</Link></section>;
}
