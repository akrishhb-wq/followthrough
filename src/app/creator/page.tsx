import Link from "next/link";
import { eq } from "drizzle-orm";
import { setUpPayouts } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { percent, plural, shortDate } from "@/lib/format";
import { creatorChallenges } from "@/server/dashboard";
import { users } from "@/server/schema";
import { ctx, currentUser, requireUser } from "@/server/session";

export const metadata = { title: "Create" };

export default async function Creator({ searchParams }: PageProps<"/creator">) {
  const c = await ctx();
  if (!(await currentUser())) {
    return (
      <main className="narrow stack" style={{ gap: 24 }}>
        <h1>Run a challenge your followers will finish</h1>
        <p className="lead">Pick a daily task, a price and a fixed reward. We take the payments, check the proof and send the rewards.</p>
        <dl className="facts">
          <div><dt>We take</dt><dd>{c.env.feeBps / 100}% of each sale</dd></div>
          <div><dt>Rewards</dt><dd>Come from your share, and only for people who finish</dd></div>
          <div><dt>Your money</dt><dd>Paid out once results are final, 72 hours after the last day</dd></div>
          <div><dt>Not allowed</dt><dd>Weight loss, fasting, extreme exercise, or promises about health or income</dd></div>
        </dl>
        <div><Link className="button" href="/login?next=/creator">Sign in to start</Link></div>
      </main>
    );
  }
  let user = await requireUser("/creator");
  // Back from Stripe: check whether setup is really complete.
  if ((await searchParams).payouts && user.stripeAccountId && !user.payoutsReady && c.payments && (await c.payments.accountReady(user.stripeAccountId))) {
    await c.db.update(users).set({ payoutsReady: true }).where(eq(users.id, user.id));
    user = { ...user, payoutsReady: true };
  }
  const rows = await creatorChallenges(c, user);
  return (
    <main className="narrow stack" style={{ gap: 40 }}>
      <header className="row between">
        <h1>Your challenges</h1>
        <Link className="button" href="/creator/new">New challenge</Link>
      </header>
      {rows.length ? (
        <ul className="list">
          {rows.map((r) => (
            <li key={r.challenge.id} className="stack tight">
              <Link className="title" href={`/creator/${r.challenge.id}`}>{r.challenge.title}</Link>
              <p>
                {r.challenge.status === "cancelled" ? "Cancelled" : r.challenge.status === "settled" ? (r.joined ? `${percent(r.finished, r.joined)} finished` : "Finished") : r.today < 1 ? `Starts ${shortDate(r.challenge.startDate)}` : r.today > r.challenge.lengthDays ? "In review" : `Day ${r.today} of ${r.challenge.lengthDays}`}. {plural(r.joined, "person", "people")} in.
                {r.waiting > 0 && r.challenge.status === "open" && <strong> {plural(r.waiting, "proof")} waiting.</strong>}
              </p>
            </li>
          ))}
        </ul>
      ) : <p>You haven&apos;t run one yet.</p>}
      {c.payments && (
        <section className="stack">
          <h2>Payouts</h2>
          {user.payoutsReady ? <p>Payouts are set up. Your share goes to your Stripe account when results are final.</p> : (
            <>
              <p>To charge for a challenge, set up payouts with Stripe. Free challenges don&apos;t need this.</p>
              <ActionForm action={setUpPayouts} submit={user.stripeAccountId ? "Finish payout setup" : "Set up payouts"} plain />
            </>
          )}
        </section>
      )}
    </main>
  );
}
