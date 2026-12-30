import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { appeal, askRefund, leaveChallenge, sendProof, share } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Calendar } from "@/components/calendar";
import { Camera } from "@/components/camera";
import { rewardText } from "@/components/challenge-list";
import { CopyLink } from "@/components/copy";
import { dateTime, money, plural, shortDate } from "@/lib/format";
import { RULES } from "@/lib/rules";
import { appealDeadline, reviewsClose, todaysCode } from "@/server/checkins";
import { participantView } from "@/server/enrolments";
import { ctx, requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Your challenge" };

export default async function Enrolment({ params }: PageProps<"/e/[id]">) {
  const { id } = await params;
  const user = await requireUser(`/e/${id}`);
  const c = await ctx();
  const view = await participantView(c, user, id);
  if (!view) notFound();
  const { challenge, enrolment, today, me, tasks, checkins } = view;
  const now = c.now();
  const running = today >= 1 && today <= challenge.lengthDays;
  const zone = challenge.timeZone;

  if (enrolment.status === "refunded" || challenge.status === "cancelled" || !me) {
    const refund = view.money.find((m) => m.kind === "refund");
    return (
      <main className="narrow stack">
        <h1>{challenge.title}</h1>
        <p>{challenge.status === "cancelled" ? "The creator cancelled this challenge." : view.tooLate ? "Your payment came through after the last place went or joining closed." : "You left this challenge."}</p>
        {refund && <p>{money(refund.amountCents)} {refund.status === "done" ? "was sent back to your card. Banks can take up to 10 days to show it." : "is on its way back to your card."}</p>}
      </main>
    );
  }

  const cashBack = view.money.find((m) => m.kind === "cash_back");
  const rejected = checkins.filter((x) => x.status === "rejected");

  return (
    <main className="stack wide">
      <header className="stack tight">
        <h1>{challenge.title}</h1>
        <p className="soft">{running ? `Day ${today} of ${challenge.lengthDays}` : today < 1 ? `Starts ${shortDate(challenge.startDate)}` : "All days done"}</p>
      </header>

      {enrolment.outcome && (
        <section className="stack">
          <h2>{enrolment.outcome === "finished" ? "You finished" : "This one is over"}</h2>
          {enrolment.outcome === "finished" ? (
            <>
              {cashBack && <p>{money(cashBack.amountCents)} {cashBack.status === "done" ? "has been sent to the card you paid with. Banks can take up to 10 days to show it." : "is on its way to the card you paid with."}</p>}
              {challenge.reward && <p><strong>{challenge.reward}</strong></p>}
              {view.rewardDetail && <blockquote>{view.rewardDetail}</blockquote>}
              <div className="row">
                {enrolment.shared ? (
                  <>
                    <CopyLink url={`${c.env.appUrl}/s/${enrolment.id}`} label="Copy your finisher card link" />
                    <ActionForm action={share} submit="Stop sharing" plain><input type="hidden" name="id" value={enrolment.id} /></ActionForm>
                  </>
                ) : (
                  <ActionForm action={share} submit="Make a public finisher card">
                    <input type="hidden" name="id" value={enrolment.id} /><input type="hidden" name="on" value="1" />
                  </ActionForm>
                )}
              </div>
            </>
          ) : (
            <p>You did {plural(me.daysDone, "day")} of {challenge.lengthDays}. {enrolment.auditNote && `Reason: ${enrolment.auditNote}`}</p>
          )}
        </section>
      )}
      {!enrolment.outcome && today > challenge.lengthDays && (
        <p className="note">Results are final after {dateTime(reviewsClose(challenge), zone)}, or once any appeal is decided.{enrolment.auditReason && !enrolment.auditResult && " Yours is getting a check by hand first."}</p>
      )}

      <div className="split">
        <div className="stack" style={{ gap: 40 }}>
          {running && tasks.map((task) => {
            const sent = checkins.find((x) => x.day === today && x.taskId === task.id);
            return (
              <section key={task.id} className="stack" aria-label={task.title}>
                <h2>{task.title}</h2>
                {sent?.status === "approved" && <p className="note">Done for today. {sent.reason}</p>}
                {sent?.status === "pending" && <p className="note">Sent. {sent.route === "peers" ? "Other participants are checking it." : "The creator is checking it."}</p>}
                {sent?.status === "rejected" && <p className="error">Not accepted: {sent.reason} You can try again today.</p>}
                {/* The key clears yesterday's photo or words, which can't count for today. */}
                {(!sent || (sent.status === "rejected" && sent.attempts < 3)) &&
                  (task.proof === "photo" ? (
                    <Camera key={today} enrolmentId={enrolment.id} taskId={task.id} day={today} codeWord={todaysCode(c, enrolment.id, today)} guide={task.guide} />
                  ) : (
                    <ActionForm key={today} action={sendProof} submit="Send proof">
                      <input type="hidden" name="enrolmentId" value={enrolment.id} />
                      <input type="hidden" name="taskId" value={task.id} />
                      <input type="hidden" name="day" value={today} />
                      <label className="field">
                        <span>{task.guide}</span>
                        <textarea name="note" required minLength={RULES.minNoteLength} maxLength={2000} />
                        <span className="hint">At least {RULES.minNoteLength} characters.</span>
                      </label>
                    </ActionForm>
                  ))}
              </section>
            );
          })}

          <Calendar days={me.days} title={challenge.title} side={`${me.daysDone} of ${challenge.lengthDays} done`} />

          {rejected.length > 0 && !enrolment.outcome && (
            <section className="stack">
              <h2>Rejected proof</h2>
              <ul className="list">
                {rejected.map((x) => {
                  const mine = view.appeals.find((a) => a.checkinId === x.id);
                  const deadline = appealDeadline(x.decidedAt!);
                  return (
                    <li key={x.id} className="stack">
                      <p><strong>Day {x.day}.</strong> {x.reason}</p>
                      {mine ? (
                        <p className="note">{mine.status === "open" ? "Your appeal is with a person now." : `Appeal declined: ${mine.decision}`}</p>
                      ) : now <= deadline ? (
                        <details>
                          <summary>Appeal by {dateTime(deadline, zone)}</summary>
                          <ActionForm action={appeal} submit="Send appeal">
                            <input type="hidden" name="id" value={x.id} />
                            <label className="field">What happened?<textarea name="reason" required minLength={10} maxLength={1000} /><span className="hint">Someone other than the creator decides. Their decision is final.</span></label>
                          </ActionForm>
                        </details>
                      ) : <p className="soft">The time to appeal has passed.</p>}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>

        <aside className="stack" style={{ gap: 40 }}>
          <dl className="facts">
            <div><dt>Streak</dt><dd>{plural(me.streak, "day")}</dd></div>
            <div><dt>Points</dt><dd>{me.points}</dd></div>
            <div><dt>Place</dt><dd>{view.rank.toLocaleString("en-AU")} of {view.people.toLocaleString("en-AU")}</dd></div>
            {!enrolment.outcome && <div><dt>Reward</dt><dd>{me.onTrack ? `On track for: ${rewardText(challenge)}` : "Out of reach now, but points still count"}</dd></div>}
            {running && me.onTrack && <div><dt>This week</dt><dd>{me.graceLeft ? "One miss left" : "No misses left"}</dd></div>}
          </dl>

          {view.nudges.length > 0 && (
            <section className="stack">
              <h2>From the creator</h2>
              {view.nudges.map((n) => (
                <div key={n.id} className="stack tight">
                  <blockquote>{n.body}</blockquote>
                  {n.videoUrl && <p><a href={n.videoUrl} rel="noopener noreferrer nofollow" target="_blank">Watch on {new URL(n.videoUrl).hostname}</a></p>}
                </div>
              ))}
            </section>
          )}

          {(today <= 1 || view.crew.length > 0) && (
            <section className="stack">
              <h2>Friends</h2>
              {view.crew.length > 0 && <ul className="list">{view.crew.map((f) => <li key={f.enrolmentId} className="row between"><span>{f.name}</span><span>{plural(f.streak, "day")} in a row</span></li>)}</ul>}
              {today <= 1 && <div><CopyLink url={`${c.env.appUrl}/c/${challenge.slug}?with=${enrolment.inviteCode}`} label="Copy invite link" /></div>}
            </section>
          )}

          {view.perks.length > 0 && (
            <section className="stack">
              <h2>Points perks</h2>
              <ul className="list">
                {view.perks.map((p) => (
                  <li key={p.id} className="stack tight">
                    <div className="row between"><strong>{p.title}</strong><span className="soft">{p.points} points</span></div>
                    {p.detail ? <blockquote>{p.detail}</blockquote> : <p className="soft">{p.points - me.points} to go</p>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="stack">
            <h2>Leaderboard</h2>
            <table>
              <thead><tr><th>Name</th><th className="r">Streak</th><th className="r">Points</th></tr></thead>
              <tbody>
                {view.top.map((s) => <tr key={s.enrolmentId} className={s.enrolmentId === id ? "me" : undefined}><td>{s.name}</td><td className="r">{s.streak}</td><td className="r">{s.points}</td></tr>)}
              </tbody>
            </table>
            <p className="soft small">Rank never changes anyone&apos;s reward.</p>
          </section>

          {!enrolment.outcome && today < 1 && (
            <ActionForm action={leaveChallenge} submit="Leave this challenge" plain confirm={challenge.priceCents ? "Leave and get a full refund? You can't rejoin." : "Leave this challenge? You can't rejoin."}>
              <input type="hidden" name="id" value={enrolment.id} />
            </ActionForm>
          )}
          {!enrolment.outcome && today >= 1 && challenge.priceCents > 0 && (
            view.appeals.some((a) => a.kind === "refund" && a.status === "open") ? <p className="note">Your refund request is with a person now.</p> : (
              <details>
                <summary>Ask for a refund</summary>
                <ActionForm action={askRefund} submit="Send request" plain>
                  <input type="hidden" name="id" value={enrolment.id} />
                  <label className="field">What went wrong?<textarea name="reason" required minLength={10} maxLength={1000} /></label>
                </ActionForm>
              </details>
            )
          )}
          {view.appeals.filter((a) => a.kind === "refund" && a.status === "declined").map((a) => <p key={a.id} className="note">Refund request declined: {a.decision}</p>)}
        </aside>
      </div>
    </main>
  );
}
