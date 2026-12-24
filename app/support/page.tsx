import type { Metadata } from 'next';
import Link from 'next/link';
import LegalPage from '../_sir/LegalPage';
import ContactForm from './ContactForm';
import { SUPPORT_EMAIL } from '@/lib/legal';

export const metadata: Metadata = { title: 'Support | SIR. NETWORK', description: 'Contact SIR. NETWORK, send a tip to the Street Committee, and get help with your account, purchases, safety and privacy.' };

export default function SupportPage() {
  return <LegalPage path="/support" eyebrow="Help and contact" title="Support" intro="Get help with your account or a purchase, or tell the Street Committee about a story.">
    <ContactForm />
    <section><h2>Email us</h2><p>You can also write to <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. Include your username and what happened. Never send your password or a security code.</p></section>
    <section><h2>I can&apos;t sign in</h2><p><Link href="/account?mode=recover">Recover your account</Link> with your email, phone number or username. If the code never arrives, check your spam folder, then email us.</p></section>
    <section><h2>Coins and payments</h2><p>Your balance and history are in your <Link href="/wallet">Wallet</Link>. If you were charged and nothing arrived, email us the date, the amount and your username.</p></section>
    <section><h2>Cancel a membership</h2><p>Open <Link href="/society">SIR. Society</Link> and manage your membership there. You keep access until the end of the period you have paid for.</p></section>
    <section><h2>Report a person or content</h2><p>Use Report in the three-dot menu on a post, under a comment or a SIR. Society discussion, or beside a direct message or live chat message. The post menu also lets you block someone, and you can unblock them in your <Link href="/account?mode=settings#blocked-accounts">account settings</Link>. You can also use the form above. If anyone is in immediate danger, contact your local emergency services first.</p></section>
    <section><h2>Privacy and your data</h2><p>Read the <Link href="/privacy">Privacy Policy</Link>, or email us to ask for a copy or a correction of your information.</p></section>
    <section><h2>Delete your account</h2><p>Go to <Link href="/account/delete">the account deletion page</Link>, or open your <Link href="/account?mode=settings">account settings</Link> and choose Delete account.</p></section>
  </LegalPage>;
}
