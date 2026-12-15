"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useSirSession } from "../_sir/session";
import { SiteHeader } from "../_sir/SiteShell";
import styles from "./Owner.module.css";

const OWNER_LOGIN = "/account?mode=login&returnTo=%2Fowner%2Fcockpit";

/** Shown instead of a production page when the signed-in account has no production access (requireOwner → 403). */
export default function OwnerAccessDenied({ handle }: { handle: string }) {
  const router = useRouter();
  const session = useSirSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const switchAccount = async () => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/logout", { method: "POST", credentials: "include" });
      if (!response.ok) throw new Error(`Sign-out failed (${response.status}).`);
      router.replace(OWNER_LOGIN);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Sign-out failed.");
      setBusy(false);
    }
  };

  return (
    <div className={styles.page}>
      <SiteHeader session={session} returnTo="/owner/cockpit" tone="light" />
      <main className={styles.main} id="main" tabIndex={-1}>
        <div className={styles.hero}>
          <div>
            <span className={styles.eyebrow}>Production access required</span>
            <h1 className={styles.heading}>Not this account.</h1>
            <p className={styles.copy}>
              You&apos;re signed in as <strong>@{handle}</strong>, which doesn&apos;t have production access. The Production Hub opens only for admin, owner, or producer accounts. Sign in with your production account to continue.
            </p>
            <div className={styles.actions}>
              <button className="sir-btn sir-btn-lime" type="button" onClick={() => void switchAccount()} disabled={busy}>{busy ? "Signing out…" : "Sign in with a different account"}</button>
              <Link className="sir-btn sir-btn-out" href="/">Back to SIR. NETWORK</Link>
            </div>
            {error ? <p className={styles.notice} role="alert">{error}</p> : null}
          </div>
        </div>
      </main>
    </div>
  );
}
