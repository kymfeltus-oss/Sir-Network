import type { Metadata } from 'next';
import Link from 'next/link';
import LegalPage from '../_sir/LegalPage';
import { LEGAL_UPDATED, OPERATOR, SUPPORT_EMAIL } from '@/lib/legal';

export const metadata: Metadata = { title: 'Terms of Service | SIR. NETWORK', description: 'The rules for using SIR. NETWORK, its content, coins and memberships.' };

const email = <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>;

export default function TermsPage() {
  return <LegalPage path="/terms" eyebrow="The agreement" title="Terms of Service" updated={LEGAL_UPDATED} intro={`These terms are an agreement between you and ${OPERATOR}. By creating an account or using the service, you accept them.`}>
    <section><h2>Your account</h2><ul>
      <li>You must be at least 18. If the age of majority where you live is higher, you must have reached it. We may ask you to confirm your age, and an account that belongs to someone under 18 is put on hold until they turn 18.</li>
      <li>Give accurate details, keep your password private, and tell us if someone else gets into your account.</li>
      <li>You are responsible for what happens under your account. Do not impersonate anyone.</li>
    </ul></section>
    <section><h2>What is not allowed</h2>
      <p>There is no tolerance for objectionable content or abusive behaviour. Do not post, send, stream or promote:</p><ul>
      <li>Harassment, threats, hate, or content that encourages violence or self-harm.</li>
      <li>Sexual content involving minors, or sexual content shared without consent. We report child sexual abuse material to the authorities.</li>
      <li>Pornography, graphic violence, illegal goods or illegal activity.</li>
      <li>Someone else&apos;s private information, or work you do not have the right to use.</li>
      <li>Spam, scams, malware, fake engagement, or attempts to break or overload the service.</li>
    </ul></section>
    <section><h2>Reporting and enforcement</h2><p>Use Report on a post, comment, direct message, live chat message or SIR. Society discussion, or email {email} with the username, a link or screenshot, and what happened. You can also block anyone, which hides you from each other. We may remove content, limit features, or suspend or close accounts that break these terms. If you think we got a decision wrong, reply and ask for a review.</p></section>
    <section><h2>Your content</h2><p>You own what you create. You give us permission to host, copy, format, show and distribute it as needed to run and promote the service. That permission ends when you delete the content, except for copies others have shared, recordings of a live you took part in, and anything we must keep by law.</p>
      <p>If you believe something here infringes your copyright, email {email} with the work, the link, your contact details and a statement that your claim is accurate and made in good faith.</p></section>
    <section><h2>Live broadcasts</h2><p>Lives can be recorded, replayed and shown on other platforms. If you join a live as a guest, you agree to appear in it. Only stream music, video and images you have the right to use.</p></section>
    <section><h2>Coins and gifts</h2><ul>
      <li>Coins are a digital item for use on SIR. NETWORK only. They are not money, and you cannot sell them, transfer them or exchange them for cash.</li>
      <li>A gift you send is final once it is delivered.</li>
      <li>We may hold a wallet while we look into a refund, a chargeback or suspected fraud.</li>
    </ul></section>
    <section><h2>SIR. Society memberships</h2><ul>
      <li>A paid membership renews automatically at the price shown when you join, until you cancel.</li>
      <li>Cancel any time in the Society. You keep access until the end of the period you have paid for.</li>
      <li>If you delete your account, your membership and access end immediately.</li>
    </ul></section>
    <section><h2>Refunds</h2><p>If a charge looks wrong or something you bought did not work, email {email}. Nothing in these terms limits refund or consumer rights the law gives you.</p></section>
    <section><h2>Ending your account</h2><p>You can <Link href="/account/delete">delete your account</Link> at any time. Unused coins are lost when you do. We may end or suspend an account that breaks these terms or puts others at risk.</p></section>
    <section><h2>The service</h2><p>We work to keep SIR. NETWORK running well, but it is provided as it is, without a promise that it will always be available or free of errors. As far as the law allows, we are not responsible for indirect losses or for what other people post. Nothing here excludes responsibility that cannot legally be excluded.</p></section>
    <section><h2>If you use our mobile app</h2><p>These terms are between you and us, not Apple or Google. They are not responsible for the app, its content or its support. If you got the app from Apple&apos;s App Store, Apple and its subsidiaries may enforce these terms against you as third-party beneficiaries, and you must also follow the App Store&apos;s own terms.</p></section>
    <section><h2>Changes and contact</h2><p>If we change these terms we will update the date above, and tell you in the service when the change is significant. Our <Link href="/privacy">Privacy Policy</Link> explains how we handle your information. Questions go to {email}.</p></section>
  </LegalPage>;
}
