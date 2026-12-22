import Link from "next/link";
import { ctx } from "@/server/session";

export const metadata = { title: "Terms" };

export default async function Terms() {
  const { env } = await ctx();
  return (
    <main className="narrow prose">
      <h1>Terms</h1>
      <p className="note">Draft. A lawyer needs to review these before the site takes real payments.</p>
      <p>By using Followthrough you agree to these terms and to <Link href="/rules">the rules</Link>.</p>
      <h2>Your account</h2>
      <p>Use your own email and one account. Paid challenges are for people aged 18 and over.</p>
      <h2>Who does what</h2>
      <p>Creators design and run their challenges. We take payments, check proof, decide appeals and send rewards. Stripe processes payments. We hold sales on our Stripe balance until results are final, then pay the finisher&apos;s cash back and the creator&apos;s share.</p>
      <h2>Look after yourself</h2>
      <p>Challenges aren&apos;t medical, financial or professional advice. Stop if something hurts, and use your days off.</p>
      <h2>What isn&apos;t allowed</h2>
      <p>Faked or reused proof, more than one account, content that is illegal or harms others, and photos of people who haven&apos;t agreed to be in them. We can close a place or an account for this. You can appeal.</p>
      <h2>Your consumer rights</h2>
      <p>Our services come with guarantees that can&apos;t be excluded under Australian Consumer Law. Nothing in these terms changes that.</p>
      {env.supportEmail && <><h2>Contact</h2><p><a href={`mailto:${env.supportEmail}`}>{env.supportEmail}</a></p></>}
    </main>
  );
}
