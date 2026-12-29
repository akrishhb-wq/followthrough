import Link from "next/link";
import { RULES } from "@/lib/rules";
import { ctx, currentUser } from "@/server/session";

export const metadata = { title: "Privacy" };

export default async function Privacy() {
  const [{ env }, user] = await Promise.all([ctx(), currentUser()]);
  return (
    <main className="narrow prose">
      <h1>Privacy</h1>
      <p className="note">Draft. Review this before real people use the site.</p>
      <h2>What we keep</h2>
      <p>Your email, the name you choose, your time zone, the challenges you join, your proof and the decisions made about it. For payments we keep Stripe&apos;s references and a fingerprint of the card, never the card number.</p>
      <p>When you ask for a sign in code we keep a scrambled copy of your internet address for about a day, to stop people requesting too many.</p>
      <p>We use your time zone to send reminders in your evening. Every reminder has a link to stop them. We also email you when your proof is rejected, an appeal is decided or your result is final. If you ask to hear when a challenge runs again, we email you once. The creator sees how many people asked, not who. You come off the list then, or after a year. We keep those emails for {RULES.photoRetentionDays} days.</p>
      <h2>Who sees your proof</h2>
      <p>You, the creator, our team, and up to three participants if your proof needs a second look. Those participants don&apos;t see your name. Keep faces and private details out of your photos.</p>
      <p>Photos are re-saved when you send them, which removes location and camera details. They&apos;re deleted {RULES.photoRetentionDays} days after your result is final.</p>
      <h2>Automatic checks</h2>
      <p>{env.anthropicKey ? "Your proof and that day's code words are sent to Anthropic, whose Claude model says whether they match the task. We don't send your name or email. Anthropic may keep requests for up to 30 days for safety." : "Automatic checks are off right now, so people review every proof."} A person makes every decision to reject.</p>
      <h2>Other people in your challenge</h2>
      <p>They see your name, streak and points. The creator can also download a list with your name, the day you joined, your days done and your reward, but not your email. A finisher card is public only if you make one, and you can take it down.</p>
      <h2>Companies we use</h2>
      <p>Stripe for payments, Resend for email, Anthropic for proof checks, and our hosting and database providers. We don&apos;t sell your data or use tracking cookies. The one cookie we set keeps you signed in.</p>
      <h2>Your choices</h2>
      <p>{user ? <a href="/api/export">Download your data</a> : "Sign in to download your data"} or <Link href="/delete">delete your account</Link> at any time. If a paid challenge has started, or you&apos;re running one, its result has to be final first.{env.supportEmail && <> Questions go to <a href={`mailto:${env.supportEmail}`}>{env.supportEmail}</a>.</>}</p>
      <p>When you delete your account we keep payment records and which days counted towards them, a log of decisions people made, and challenges you ran that others joined. We take your name and email off all of these.</p>
    </main>
  );
}
