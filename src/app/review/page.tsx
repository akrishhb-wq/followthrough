import { reviewPeer } from "@/app/actions";
import { Decide, Evidence } from "@/components/verdict";
import { POINTS } from "@/lib/rules";
import { reviewQueue } from "@/server/checkins";
import { ctx, requireUser } from "@/server/session";

export const metadata = { title: "Review" };

export default async function Review() {
  const user = await requireUser("/review");
  const queue = await reviewQueue(await ctx(), user);
  return (
    <main className="narrow stack" style={{ gap: 32 }}>
      <header className="stack">
        <h1>Review proof</h1>
        <p>Does it show the task, done that day? Two people agreeing decides it. You earn {POINTS.review} points each time.</p>
      </header>
      {queue.length ? (
        <ul className="list">
          {queue.map((q) => (
            <li key={q.id} className="stack">
              <div className="stack tight"><h2>{q.task}</h2><p className="soft">{q.challenge}, day {q.day}. {q.guide}</p></div>
              <Evidence {...q} />
              <Decide id={q.id} action={reviewPeer} yes="Looks right" no="Doesn't match" about={`${q.task}, day ${q.day}`} />
            </li>
          ))}
        </ul>
      ) : <p className="note">Nothing to review right now.</p>}
    </main>
  );
}
