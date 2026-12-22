import Link from "next/link";
import styles from "./SocietyLiveGateScreen.module.css";

type Props = {
  minTierRank: number;
};

function gateCopy(minTierRank: number) {
  if (minTierRank >= 3) return {
    label: "SIR Society Live / Founding Socialites",
    title: "Founding Socialites only.",
    detail: "This broadcast is exclusive to Founding Socialite members ($30).",
  };
  if (minTierRank === 2) return {
    label: "SIR Society Live / Members only",
    title: "The room is reserved.",
    detail: "This broadcast is exclusive to Premier Socialite ($15) and Founding Socialite ($30) members.",
  };
  return {
    label: "SIR Society Live / Paid members only",
    title: "The room is reserved.",
    detail: "This broadcast is exclusive to Socialite ($5), Premier Socialite ($15), and Founding Socialite ($30) members.",
  };
}

export default function SocietyLiveGateScreen({ minTierRank }: Props) {
  const copy = gateCopy(minTierRank);
  return (
    <main className={styles.screen} aria-labelledby="society-live-gate-title">
      <div className={styles.mark} aria-hidden="true"><span>SIR</span><i /></div>
      <p className={styles.kicker}>{copy.label}</p>
      <h1 id="society-live-gate-title">{copy.title}<span className="sir-dot">.</span></h1>
      <p className={styles.detail}>{copy.detail}</p>
      <div className={styles.actions}>
        <Link className={styles.primary} href="/society">Explore SIR Society</Link>
        <Link className={styles.secondary} href="/account?mode=login&returnTo=%2Flive%2Fstream">Sign in</Link>
      </div>
      <p className={styles.note}>Membership unlocks Society rooms, live conversations, and more from SIR. NETWORK.</p>
    </main>
  );
}
