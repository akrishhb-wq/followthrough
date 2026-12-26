import Link from "next/link";
import { reminders } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { money, plural, shortDate } from "@/lib/format";
import { myChallenges } from "@/server/enrolments";
import { ctx, requireUser } from "@/server/session";

export const metadata = { title: "Today" };

export default async function Today() {
  const user = await requireUser("/today");
  const rows = await myChallenges(await ctx(), user);
  const running = rows.filter((r) => r.enrolment.status === "active" && r.challenge.status === "open");
  const past = rows.filter((r) => !running.includes(r));

  const line = (r: (typeof rows)[number]) => {
    if (r.enrolment.status === "refunded") return r.challenge.priceCents ? `Closed. ${money(r.challenge.priceCents)} refunded.` : "Closed.";
    if (r.enrolment.outcome === "finished") return "You finished.";
    if (r.enrolment.outcome === "missed") return `${plural(r.progress.daysDone, "day")} done.`;
    if (r.today < 1) return `Starts ${shortDate(r.challenge.startDate)}.`;
    if (r.today > r.challenge.lengthDays) return "Finished. Results are being checked.";
    const state = r.progress.days[r.today - 1];
    return `Day ${r.today} of ${r.challenge.lengthDays}. ${state === "done" ? "Today is done." : state === "waiting" ? "Today's proof is being checked." : "Today's proof is still to do."}`;
  };
  const list = (items: typeof rows) => (
    <ul className="list">
      {items.map((r) => (
        <li key={r.enrolment.id} className="stack tight">
          <Link className="title" href={`/e/${r.enrolment.id}`}>{r.challenge.title}</Link>
          <p>{line(r)}{r.progress.streak > 1 && r.challenge.status === "open" && ` ${r.progress.streak} day streak.`}</p>
        </li>
      ))}
    </ul>
  );

  return (
    <main className="narrow stack" style={{ gap: 40 }}>
      <h1>Hi {user.name}</h1>
      {running.length ? list(running) : <p>You&apos;re not in a challenge yet. <Link href="/#open">See what&apos;s open</Link>.</p>}
      {running.length > 0 && (
        <section className="stack">
          <p>{user.reminders ? "We'll email you at 6 pm if you still have proof to send." : "Daily reminders are off."}</p>
          <ActionForm action={reminders} submit={user.reminders ? "Turn off reminders" : "Turn on reminders"} plain>
            <input type="hidden" name="on" value={user.reminders ? "0" : "1"} />
          </ActionForm>
        </section>
      )}
      {past.length > 0 && <section className="stack"><h2>Past challenges</h2>{list(past)}</section>}
      <div className="row">
        <a href="/api/export">Download my data</a>
        <Link href="/delete">Delete my account</Link>
      </div>
    </main>
  );
}
