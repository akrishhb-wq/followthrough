import { notFound } from "next/navigation";
import { ruleOnAppeal, ruleOnAudit } from "@/app/actions";
import { Decide, Evidence } from "@/components/verdict";
import { dateTime, money, percent, plural } from "@/lib/format";
import { adminQueue } from "@/server/appeals";
import { isAdmin } from "@/server/auth";
import { decisionLog, paidFinishRate } from "@/server/dashboard";
import { ctx, requireUser } from "@/server/session";

export const metadata = { title: "Admin" };

export default async function Admin() {
  const user = await requireUser("/admin");
  const c = await ctx();
  if (!isAdmin(c, user)) notFound();
  const [queue, log, rate] = await Promise.all([adminQueue(c, user), decisionLog(c), paidFinishRate(c)]);
  return (
    <main className="narrow stack wide">
      <header className="stack">
        <h1>Admin</h1>
        {rate.people > 0 && <p>{percent(rate.finished, rate.people)} of {plural(rate.people, "paid place")} finished. The target is 40%.</p>}
      </header>
      {queue.stuck.length > 0 && (
        <section className="stack">
          <h2>Money that hasn&apos;t moved</h2>
          {queue.stuck.map((s) => <p key={s.key} className="error">{s.kind.replaceAll("_", " ")} of {money(s.amountCents)} failed {s.attempts} times: {s.error}</p>)}
        </section>
      )}
      <section className="stack">
        <h2>Appeals and refund requests</h2>
        {queue.appeals.length ? (
          <ul className="list">
            {queue.appeals.map(({ appeal, proof, ...row }) => (
              <li key={appeal.id} className="stack">
                <p><strong>{row.name}</strong> ({row.email}) in {row.challenge}. {appeal.kind === "refund" ? `Wants ${money(row.priceCents)} back.` : `Day ${proof?.day}, ${row.task}. Rejected because: ${proof?.reason}`}</p>
                <blockquote>{appeal.reason}</blockquote>
                {proof?.id && <Evidence {...proof} />}
                <Decide id={appeal.id} action={ruleOnAppeal} field="note" yes={appeal.kind === "refund" ? "Refund in full" : "Accept the proof"} no="Decline" about={row.name} />
              </li>
            ))}
          </ul>
        ) : <p className="note">Nothing open.</p>}
      </section>
      <section className="stack">
        <h2>Checks before payout</h2>
        {queue.audits.length ? (
          <ul className="list">
            {queue.audits.map((a) => (
              <li key={a.id} className="stack">
                <p><strong>{a.name}</strong> in {a.challenge}. {a.reason}. {money(a.cashBackCents)} cash back at stake.</p>
                {/* eslint-disable-next-line @next/next/no-img-element -- private, so it must skip the shared image cache */}
                <div className="cols">{a.proofIds.map((p) => <img key={p} className="shot" src={`/api/photo/${p}`} alt="Proof photo" loading="lazy" />)}</div>
                <Decide id={a.id} action={ruleOnAudit} field="note" optional yes="Passes" no="Fails" about={a.name} />
              </li>
            ))}
          </ul>
        ) : <p className="note">Nothing to check.</p>}
      </section>
      <section className="stack">
        <h2>Decision log</h2>
        <div className="scroll" role="region" aria-label="Decision log" tabIndex={0}><table><thead><tr><th>When</th><th>What</th><th>Why</th></tr></thead><tbody>{log.map((l) => <tr key={l.id}><td className="soft">{dateTime(l.createdAt, "Australia/Sydney")}</td><td>{l.action}</td><td>{String(l.detail.note ?? l.detail.reason ?? "")}</td></tr>)}</tbody></table></div>
      </section>
    </main>
  );
}
