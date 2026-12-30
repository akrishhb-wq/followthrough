import Link from "next/link";
import { Calendar } from "@/components/calendar";
import { ChallengeList } from "@/components/challenge-list";
import { Pages } from "@/components/pages";
import { RULES } from "@/lib/rules";
import type { DayState } from "@/lib/progress";
import { openChallenges } from "@/server/challenges";
import { ctx } from "@/server/session";

const EXAMPLE: DayState[] = Array.from({ length: 21 }, (_, i) => (i === 9 ? "grace" : i < 16 ? "done" : i === 16 ? "today" : "ahead"));

export default async function Home({ searchParams }: PageProps<"/">) {
  const query = await searchParams;
  const { rows, page } = await openChallenges(await ctx(), query.page);
  return (
    <main className="stack wide">
      <section className="hero">
        <div className="stack" style={{ gap: 24 }}>
          <h1>Finish the challenge and get part of your money back</h1>
          <p className="lead">Creators run it. You show proof each day. Everyone who finishes gets the same reward, set before day 1.</p>
          <div className="row">
            <a className="button" href="#open">See open challenges</a>
            <Link className="button plain" href="/creator">Run your own</Link>
          </div>
        </div>
        <div className="example">
          <Calendar days={EXAMPLE} title="Read 20 pages a day" side="Example, day 17 of 21" />
        </div>
      </section>

      <section id="open" className="stack">
        <h2>Open challenges</h2>
        {rows.length ? (
          <>
            <ChallengeList rows={rows} />
            <Pages of={page} name="page" label="Open challenges" at="open" query={query} />
          </>
        ) : (
          <p>Nothing is open right now. <Link href="/creator/new">Start the first one</Link>.</p>
        )}
      </section>

      <section className="split">
        <div className="stack">
          <h2>How it works</h2>
          <dl className="facts">
            <div><dt>Each day</dt><dd>Do the task and send proof. A photo needs two code words that are new every day.</dd></div>
            <div><dt>Bad days</dt><dd>You can miss one day in every seven and still finish.</dd></div>
            <div><dt>Checks</dt><dd>Clear proof is approved straight away. If it&apos;s unclear, a person decides.</dd></div>
            <div><dt>The end</dt><dd>After a {RULES.reviewWindowHours} hour review, rewards go out. Cash goes back to the card you paid with.</dd></div>
          </dl>
        </div>
        <div className="stack">
          <h2>Not a bet</h2>
          <p>You pay for the program. The creator pays for rewards from their own share, so nobody earns more because someone else dropped out.</p>
          <p><Link href="/rules">Read the full rules</Link></p>
        </div>
      </section>
    </main>
  );
}
