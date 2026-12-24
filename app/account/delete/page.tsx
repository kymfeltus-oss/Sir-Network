import type { Metadata } from 'next';
import Link from 'next/link';
import LegalPage from '../../_sir/LegalPage';
import styles from '../../_sir/LegalPage.module.css';
import { SUPPORT_EMAIL } from '@/lib/legal';
import DeleteAccount from '../DeleteAccount';

export const metadata: Metadata = { title: 'Delete your account | SIR. NETWORK', description: 'Delete your SIR. NETWORK account and see what is erased and what is kept.' };

export default function DeleteAccountPage() {
  return <LegalPage path="/account/delete" eyebrow="SIR. NETWORK account" title="Delete your account" intro="You can delete your SIR. NETWORK account here, without the app. It happens straight away and can't be undone.">
    <div className={styles.contact}><DeleteAccount /></div>
    <section><h2>What is deleted</h2><ul>
      <li>Your profile, photos, contact details, date of birth and password.</li>
      <li>Your posts, stories, comments, likes and uploaded files.</li>
      <li>Every direct message and live chat message you sent. Messages other people sent you stay in their inbox.</li>
      <li>Your followers, follows and links to your other profiles. Circles you own pass to another member.</li>
      <li>Your sign-in sessions on every device, and any live alerts.</li>
      <li>Your SIR. Society membership, which is cancelled immediately, and your coins.</li>
    </ul></section>
    <section><h2>What is kept</h2><p>Purchases, invoices, coin and gift history are kept for as long as tax, accounting and fraud rules require. They stay under an anonymous account number, without your name or contact details. Stripe keeps its own payment records. The <Link href="/privacy">Privacy Policy</Link> has the details.</p></section>
    <section><h2>Can&apos;t sign in?</h2><p>First try to <Link href="/account?mode=recover&returnTo=%2Faccount%2Fdelete">recover your account</Link>. If that doesn&apos;t work, email <a href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Delete my account')}`}>{SUPPORT_EMAIL}</a> from the address on the account, with your username, and ask us to delete it. We will check that the account is yours first.</p></section>
  </LegalPage>;
}
