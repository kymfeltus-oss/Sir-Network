import type { Metadata } from 'next';
import Link from 'next/link';
import LegalPage from '../_sir/LegalPage';
import { OPERATOR, SUPPORT_EMAIL } from '@/lib/legal';

export const metadata: Metadata = { title: 'Privacy Policy | SIR. NETWORK', description: 'What SIR. NETWORK collects, why, who it is shared with and how to delete it.' };

const email = <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>;

export default function PrivacyPage() {
  return <LegalPage path="/privacy" eyebrow="Your information" title="Privacy Policy" updated="December 28, 2026" intro={`This policy covers the SIR. NETWORK website and apps, run by ${OPERATOR}. It explains what we collect, why, and the choices you have.`}>
    <section><h2>What we collect</h2><ul>
      <li><strong>Account details:</strong> your email address or mobile number, name, username, date of birth and password. Passwords are stored only in a scrambled form we cannot read.</li>
      <li><strong>Profile:</strong> your photo, cover, bio, pronouns, website and interests, if you add them.</li>
      <li><strong>What you post and send:</strong> posts, photos, videos, stories, comments, likes, votes, direct messages, circles, live chat and gifts.</li>
      <li><strong>Camera and microphone:</strong> only when you broadcast or join a live as a guest, and only after your device asks you. A live can be seen by its audience and may be recorded.</li>
      <li><strong>Purchases:</strong> what you bought, the amount, the date and its status. Card details go straight to Stripe. We never see or store your full card number.</li>
      <li><strong>Device and security information:</strong> device type, IP address, approximate city and when you were last active. This keeps you signed in and lets you review your devices.</li>
      <li><strong>Messages to us and tips:</strong> what you write on our <Link href="/support">Support</Link> page, your name and email, any file you attach, and your account if you are signed in. If you choose Submit Anonymously, we save only the tip, its link and file, and the day it arrived: no name, email, username, account or IP address. We remove the location saved inside photos and videos before we store them, here and everywhere else you upload one. Our hosting provider may still keep short-lived technical logs of visits.</li>
      <li><strong>Reports and blocks:</strong> what you report and why, and the accounts you block. If you report a direct message, our team can read that message. We do not tell the person.</li>
      <li><strong>Viewing activity:</strong> counts and watch time for lives, posts and replays.</li>
    </ul></section>
    <section><h2>How we use it</h2><ul>
      <li>To run your account, show your content to the people you choose, and deliver messages and lives.</li>
      <li>To process coins, gifts, memberships and other purchases.</li>
      <li>To send security codes, account notices and, if you ask for them, live alerts and event updates.</li>
      <li>To suggest people and content. You choose this when you sign up.</li>
      <li>To keep the service safe, fix problems, enforce our <Link href="/terms">Terms</Link> and meet legal duties.</li>
      <li>To measure how the network is doing, in totals that do not identify you.</li>
    </ul></section>
    <section><h2>Who we share it with</h2>
      <p>We do not sell your personal information, and there are no advertising trackers on this service. We share information only with:</p><ul>
      <li><strong>Other people,</strong> when you post publicly, message them or take part in a live. Your name, username and photo appear with what you share.</li>
      <li><strong>Companies that run parts of the service for us:</strong> Vercel (hosting and files), Neon (database), Stripe (payments), Resend (email), Twilio and SlickText (text messages), and LiveKit, Mux and Cloudflare (live video).</li>
      <li><strong>AI services:</strong> Anthropic helps write some of our co-host&apos;s lines and on-screen answers, and OpenAI or ElevenLabs may voice what the co-host says. We send them show material our hosts write, such as notes, prompts and lines to voice. We never add members&apos; names, usernames, messages or gift details to it. Because hosts type this material by hand, we also check it before it goes and hold back what looks like a member&apos;s name or username, an email address, a phone number or words from recent chat. That check can miss something, such as a nickname or a description of a person.</li>
      <li><strong>Other video platforms:</strong> a live may also be broadcast on services such as YouTube. If you appear in it, you appear there too.</li>
      <li><strong>Authorities,</strong> when the law requires it or to protect someone from harm.</li>
    </ul></section>
    <section><h2>Cookies and storage</h2><p>We use cookies to keep you signed in and to remember a device you choose to trust. Your browser also remembers a few settings on the device itself. Videos played from YouTube may set YouTube&apos;s own cookies.</p></section>
    <section><h2>How long we keep it</h2><p>We keep your information while your account is open. When you delete your account, your profile, posts, messages you sent, and sign-in sessions are erased from the live service straight away. Backup copies expire on our database provider&apos;s normal schedule. An anonymous tip cannot be found or erased this way, because nothing connects it to you.</p>
      <p>Payment records are the exception. We keep purchases, invoices and coin history for as long as tax, accounting and fraud rules require, under an anonymous account number instead of your name or contact details. Stripe keeps its own payment records, including details you gave it at checkout, under its own policy.</p></section>
    <section><h2>Your choices</h2><ul>
      <li>Edit your profile, make it private and sign out other devices in <Link href="/account?mode=settings">account settings</Link>.</li>
      <li>Delete your account at any time from settings or at <Link href="/account/delete">the account deletion page</Link>.</li>
      <li>Reply STOP to end text alerts, or use the unsubscribe link in any alert email.</li>
      <li>Turn camera and microphone access off in your device settings.</li>
      <li>Ask for a copy or a correction of your information, or object to how we use it, by emailing {email}. Depending on where you live, you may have further rights, including complaining to your data protection authority.</li>
    </ul></section>
    <section><h2>Children</h2><p>SIR. NETWORK is for adults aged 18 and older. We use the date of birth you give us to enforce that, and we do not knowingly collect information from anyone under 18. An account we learn belongs to someone under 18 is put on hold until they turn 18: it cannot be used or seen, and nothing in it is deleted. If you believe someone under 18 has an account, or you are their parent or guardian and want it deleted, email {email}.</p></section>
    <section><h2>Security and location</h2><p>Information is encrypted on its way between your device and the service, and access to it is limited. No online service can promise perfect security. Our providers may process information in the United States and other countries.</p></section>
    <section><h2>Changes and contact</h2><p>If we change this policy we will update the date above, and tell you in the service when the change is significant. Questions and privacy requests go to {email}.</p></section>
  </LegalPage>;
}
