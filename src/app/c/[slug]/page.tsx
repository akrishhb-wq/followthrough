import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { interest, joinChallenge } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { rewardText } from "@/components/challenge-list";
import { money, plural, shortDate } from "@/lib/format";
import { RULES } from "@/lib/rules";
import { addDays } from "@/lib/time";
import { challengeBySlug, isOver, joinable, placesLeft, wordsVersion } from "@/server/challenges";
import { isInterested } from "@/server/interest";
import { enrolments } from "@/server/schema";
import { ctx, currentUser } from "@/server/session";

export async function generateMetadata({ params }: PageProps<"/c/[slug]">): Promise<Metadata> {
  const found = await challengeBySlug(await ctx(), (await params).slug);
  if (!found) return {};
  const { title, summary, slug, status } = found.challenge;
  const description = `${summary} Finishers get: ${rewardText(found.challenge)}.`;
  // The address without a friend's invite code, which is only for the person they sent it to.
  const url = `/c/${slug}`;
  return { title, description, alternates: { canonical: url }, openGraph: { siteName: "Followthrough", type: "website", title, description, url }, ...(status === "cancelled" ? { robots: { index: false } } : {}) };
}

export default async function ChallengePage({ params, searchParams }: PageProps<"/c/[slug]">) {
  const [c, user, { slug }, query] = await Promise.all([ctx(), currentUser(), params, searchParams]);
  const found = await challengeBySlug(c, slug);
  if (!found) notFound();
  const { challenge, creator, creatorGone, tasks, perks, joined } = found;
  const invite = typeof query.with === "string" ? query.with : "";
  const [place] = user ? await c.db.select().from(enrolments).where(and(eq(enrolments.challengeId, challenge.id), eq(enrolments.userId, user.id))) : [];
  const taking = joinable(c, challenge);
  const left = taking ? await placesLeft(c, c.db, challenge, user?.id) : null;
  const open = taking && left !== 0;
  const listed = user && !open ? await isInterested(c, user, challenge.id) : false;
  const paid = challenge.priceCents > 0;
  const here = `/c/${slug}${invite ? `?with=${encodeURIComponent(invite)}` : ""}`;

  return (
    <main className="split">
      <div className="stack" style={{ gap: 40 }}>
        <header className="stack">
          <h1>{challenge.title}</h1>
          <p className="lead">{challenge.summary}</p>
          <p className="soft">With {creator}{joined > 0 && `. ${plural(joined, "person", "people")} in so far`}.</p>
        </header>

        <section className="stack">
          <h2>What you do each day</h2>
          <ul className="list">
            {tasks.map((t) => (
              <li key={t.id} className="stack tight">
                <h3>{t.title}</h3>
                <p>{t.proof === "photo" ? "Photo proof" : "Written proof"}: {t.guide}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="stack">
          <h2>What you get for finishing</h2>
          {challenge.cashBackCents > 0 && <p><strong>{money(challenge.cashBackCents)} back</strong> to the card you paid with. Every finisher gets the same amount, paid by {creator}.</p>}
          {challenge.reward && <p><strong>{challenge.reward}</strong></p>}
          {!challenge.cashBackCents && !challenge.reward && <p>Points and a finisher card you can share.</p>}
          {perks.length > 0 && (
            <>
              <h3>Unlocked with points along the way</h3>
              <ul>{perks.map((p) => <li key={p.id}>{p.title} at {p.points} points</li>)}</ul>
            </>
          )}
        </section>
      </div>

      <aside className="stack" style={{ gap: 28 }}>
        <dl className="facts">
          <div><dt>Price</dt><dd>{paid ? money(challenge.priceCents) : "Free"}</dd></div>
          <div><dt>Starts</dt><dd>{shortDate(challenge.startDate)}</dd></div>
          <div><dt>Ends</dt><dd>{shortDate(addDays(challenge.startDate, challenge.lengthDays - 1))}</dd></div>
          {left !== null && <div><dt>Places</dt><dd>{left ? `${left.toLocaleString("en-AU")} left` : "Full"}</dd></div>}
          <div><dt>Days off</dt><dd>One in every seven</dd></div>
          <div><dt>Days turn at</dt><dd>Midnight, {challenge.timeZone.split("/").pop()!.replaceAll("_", " ")}</dd></div>
        </dl>
        {place?.status === "active" ? (
          <div><Link className="button" href={`/e/${place.id}`}>Open your challenge</Link></div>
        ) : user?.id === challenge.creatorId ? (
          <div><Link className="button" href={`/creator/${challenge.id}`}>Open your dashboard</Link></div>
        ) : !open ? (
          <section className="stack">
            <p className="note">{challenge.status === "cancelled" ? "This challenge was cancelled." : isOver(c, challenge) ? "This challenge is over." : taking ? "This challenge is full." : "This challenge has started."}</p>
            {creatorGone ? null : !user?.name ? (
              <div><Link className="button" href={`/login?next=${encodeURIComponent(here)}`}>Sign in to hear about the next one</Link></div>
            ) : (
              <>
                {listed && <p>We&apos;ll email you once if {creator} runs it again.</p>}
                <ActionForm key={String(listed)} action={interest} submit={listed ? "Take me off the list" : "Email me if it runs again"} plain={listed} said={listed ? "You're off the list." : "You're on the list."}>
                  <input type="hidden" name="id" value={challenge.id} />
                  <input type="hidden" name="on" value={listed ? "0" : "1"} />
                </ActionForm>
              </>
            )}
          </section>
        ) : place?.status === "refunded" ? (
          <p className="note">Your place in this challenge was closed{paid && " and your payment refunded"}.</p>
        ) : paid && !c.payments ? (
          <p className="note">Payments aren&apos;t open yet. Check back soon.</p>
        ) : !user?.name ? (
          <div><Link className="button" href={`/login?next=${encodeURIComponent(here)}`}>Sign in to join</Link></div>
        ) : (
          <ActionForm action={joinChallenge} submit={paid ? `Pay ${money(challenge.priceCents)} and join` : "Join for free"}>
            <input type="hidden" name="challengeId" value={challenge.id} />
            <input type="hidden" name="invite" value={invite} />
            <input type="hidden" name="version" value={wordsVersion(challenge)} />
            {invite && <p className="note">You&apos;re joining with a friend. You&apos;ll see each other&apos;s streaks.</p>}
            <ul className="small">
              <li>Send proof every day before midnight. You can miss one day in every seven.</li>
              <li>If proof is rejected, you have {RULES.appealWindowHours} hours to appeal to a person who isn&apos;t the creator.</li>
              {paid && <li>Full refund any time before day 1. After that, ask us and a person will decide. Your rights under Australian Consumer Law always apply.</li>}
              <li>Other participants may review your proof without seeing your name. Keep faces and private details out of photos.</li>
            </ul>
            <label className="check"><input type="checkbox" name="rules" required /><span>I&apos;ve read this and the <Link href="/rules" target="_blank">full rules</Link></span></label>
            {paid && <label className="check"><input type="checkbox" name="adult" required /><span>I&apos;m 18 or over</span></label>}
          </ActionForm>
        )}
      </aside>
    </main>
  );
}
