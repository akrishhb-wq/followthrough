import Link from "next/link";
import { notFound } from "next/navigation";
import { cancel, nudge, reviewAsCreator } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { CopyLink } from "@/components/copy";
import { Pages } from "@/components/pages";
import { Decide, Evidence } from "@/components/verdict";
import { money, percent, plural, shortDate } from "@/lib/format";
import { paged } from "@/lib/paging";
import { isOver } from "@/server/challenges";
import { dashboard } from "@/server/dashboard";
import { UserError } from "@/server/errors";
import { standingWord } from "@/server/people";
import { ctx, requireUser } from "@/server/session";

export const metadata = { title: "Dashboard" };

export default async function Dashboard({ params, searchParams }: PageProps<"/creator/[id]">) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const user = await requireUser(`/creator/${id}`);
  const c = await ctx();
  const d = await dashboard(c, user, id, query.proof).catch((error: unknown) => {
    if (error instanceof UserError) notFound();
    throw error;
  });
  const { challenge, today } = d;
  const people = paged(query.people, d.people.length, 100);
  const started = today >= 1;
  const over = today > challenge.lengthDays;
  const open = challenge.status === "open";
  const nudgeDue = open && [7, 21].find((day) => today >= day && today <= day + 1 && day < challenge.lengthDays && !d.nudges.some((n) => n.day >= day));

  return (
    <main className="stack wide">
      <header className="stack">
        <h1>{challenge.title}</h1>
        <p className="soft">{challenge.status === "cancelled" ? "Cancelled. Everyone was refunded." : !started ? `Starts ${shortDate(challenge.startDate)}` : over ? (open ? "In review" : "Finished") : `Day ${today} of ${challenge.lengthDays}`}</p>
        <div className="row">
          <CopyLink url={`${c.env.appUrl}/c/${challenge.slug}`} label="Copy link for followers" />
          <Link href={`/c/${challenge.slug}`}>See the public page</Link>
          {d.editable && <Link href={`/creator/${challenge.id}/edit`}>Edit the words</Link>}
          {isOver(c, challenge) && <Link href={`/creator/new?from=${challenge.id}`}>Run it again</Link>}
        </div>
        {d.interested > 0 && <p>{plural(d.interested, "person wants", "people want")} to hear when you run it again. We&apos;ll email them when you do.</p>}
      </header>

      <dl className="figures">
        <div><dt>Joined</dt><dd>{d.people.length.toLocaleString("en-AU")}{challenge.places !== null && ` of ${challenge.places.toLocaleString("en-AU")}`}</dd></div>
        <div><dt>{!over ? "On track" : open ? "Finished so far" : "Finished"}</dt><dd>{percent(over ? d.finished : d.onTrack, d.people.length)}</dd></div>
        <div><dt>Most drop off on</dt><dd>{d.dropOff ? `Day ${d.dropOff.day}` : "–"}</dd></div>
        <div><dt>Flagged proof</dt><dd>{d.flagged}</dd></div>
      </dl>

      {nudgeDue && <p className="note">It&apos;s day {nudgeDue}, when people tend to drift. Post a short video below to bring them back.</p>}

      <div className="split">
        <div className="stack" style={{ gap: 48 }}>
          {started && d.people.length > 0 && (
            <section className="stack">
              <h2>Check ins each day</h2>
              <div className="bars" role="img" aria-label={d.daily.filter((x) => x.checkedIn !== null).map((x) => `Day ${x.day}: ${x.checkedIn}`).join(", ")}>
                {d.daily.map((x) => <i key={x.day} title={x.checkedIn === null ? `Day ${x.day}` : `Day ${x.day}: ${x.checkedIn} checked in`} className={x.checkedIn === null ? "none" : x.day === d.dropOff?.day ? "drop" : undefined} style={{ height: `${((x.checkedIn ?? 0) / d.people.length) * 100}%` }} />)}
              </div>
              <p className="soft small">Full height is all {d.people.length.toLocaleString("en-AU")}.{d.dropOff && ` Red marks day ${d.dropOff.day}, when ${plural(d.dropOff.people, "person", "people")} fell out.`}</p>
            </section>
          )}

          <section id="proof" className="stack">
            <h2>Proof waiting</h2>
            {d.queue.rows.length ? (
              <ul className="list">
                {d.queue.rows.map((q) => (
                  <li key={q.id} className="stack">
                    <p><strong>{q.name}</strong>, day {q.day}: {q.task}. {q.route === "peers" && <span className="soft">Participants are checking this too.</span>}</p>
                    {q.flags.map((f) => <p key={f} className="error">{f}</p>)}
                    <Evidence {...q} />
                    <Decide id={q.id} action={reviewAsCreator} field="reason" optional about={`${q.name}, day ${q.day}`} />
                  </li>
                ))}
              </ul>
            ) : <p className="note">Nothing waiting for you.</p>}
            <Pages of={d.queue.page} name="proof" label="Proof" at="proof" query={query} />
          </section>

          {d.people.length > 0 && (
            <section id="people" className="stack">
              <div className="row between">
                <h2>People</h2>
                <a href={`/api/people/${challenge.id}`}>Download as CSV</a>
              </div>
              <div className="scroll" role="region" aria-label="People" tabIndex={0}>
                <table>
                  <thead><tr><th>Name</th><th>Standing</th><th className="r">Days done</th><th className="r">Streak</th></tr></thead>
                  <tbody>{d.people.slice(people.skip, people.skip + people.size).map((p) => <tr key={p.enrolmentId}><td>{p.name}</td><td>{standingWord(p)}</td><td className="r">{p.daysDone}</td><td className="r">{p.streak}</td></tr>)}</tbody>
                </table>
              </div>
              <Pages of={people} name="people" label="People" at="people" query={query} />
            </section>
          )}
        </div>

        <aside className="stack" style={{ gap: 48 }}>
          {challenge.priceCents > 0 && (
            <section className="stack">
              <h2>Money</h2>
              <dl className="facts">
                <div><dt>Sales</dt><dd>{money(d.money.salesCents)}</dd></div>
                <div><dt>Platform fee</dt><dd>{money(d.money.feeCents)}</dd></div>
                <div><dt>Cash back</dt><dd>{money(d.money.rewardCents)}{!over && " if everyone on track finishes"}</dd></div>
                <div><dt>Your share</dt><dd>{money(d.money.salesCents - d.money.feeCents - d.money.rewardCents)}</dd></div>
                <div><dt>Paid to you</dt><dd>{money(d.money.paidOutCents)}</dd></div>
              </dl>
            </section>
          )}
          {open && (
            <section className="stack">
              <h2>Message everyone</h2>
              <ActionForm action={nudge} submit="Post" done="Posted. Everyone sees it on their challenge page.">
                <input type="hidden" name="id" value={challenge.id} />
                <label className="field">Message<textarea name="body" required maxLength={500} /></label>
                <label className="field">Video link<input name="video" type="url" placeholder="https://" /><span className="hint">Optional</span></label>
              </ActionForm>
              {d.nudges.map((n) => <p key={n.id} className="small"><strong>{n.day < 1 ? "Before day 1" : `Day ${n.day}`}:</strong> {n.body}</p>)}
            </section>
          )}
          {open && !over && (
            <details>
              <summary>Cancel this challenge</summary>
              <div className="stack">
                <p>{challenge.priceCents ? `This refunds ${plural(d.people.length, "person", "people")} in full and pays you nothing.` : "This ends it for everyone."}</p>
                <ActionForm action={cancel} submit="Cancel challenge" plain confirm="Cancel for everyone? This can't be undone."><input type="hidden" name="id" value={challenge.id} /></ActionForm>
              </div>
            </details>
          )}
        </aside>
      </div>
    </main>
  );
}
