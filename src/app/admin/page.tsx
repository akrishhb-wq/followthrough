import { notFound } from "next/navigation";
import { ruleOnAppeal, ruleOnAudit } from "@/app/actions";
import { Pages } from "@/components/pages";
import { Decide, Evidence } from "@/components/verdict";
import { dateTime, money, percent, plural } from "@/lib/format";
import { adminQueue } from "@/server/appeals";
import { isAdmin } from "@/server/auth";
import { decisionLog, paidFinishRate } from "@/server/dashboard";
import { ctx, requireUser } from "@/server/session";

export const metadata = { title: "Admin" };

export default async function Admin({ searchParams }: PageProps<"/admin">) {
  const query = await searchParams;
  const user = await requireUser("/admin");
  const c = await ctx();
  if (!isAdmin(c, user)) notFound();
  const [queue, log, rate] = await Promise.all([adminQueue(c, user, query), decisionLog(c, query.log), paidFinishRate(c)]);
  return (
    <main className="narrow stack wide">
      <header className="stack">
        <h1>Admin</h1>
        {rate.people > 0 && <p>{percent(rate.finished, rate.people)} of {plural(rate.people, "paid place")} finished. The target is 40%.</p>}
      </header>
      {queue.stuck.length > 0 && (
        <section id="money" className="stack">
          <h2>Money that hasn&apos;t moved</h2>
          {queue.stuck.map((s) => <p key={s.key} className="error">{s.kind.replaceAll("_", " ")} of {money(s.amountCents)} failed {s.attempts} times: {s.error}</p>)}
          <Pages of={queue.moneyPage} name="money" label="Money" at="money" query={query} />
        </section>
      )}
      <section id="appeals" className="stack">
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
        <Pages of={queue.appealPage} name="appeals" label="Appeals" at="appeals" query={query} />
      </section>
      <section id="checks" className="stack">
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
        <Pages of={queue.checkPage} name="checks" label="Checks" at="checks" query={query} />
      </section>
      <section id="log" className="stack">
        <h2>Decision log</h2>
        <div className="scroll" role="region" aria-label="Decision log" tabIndex={0}><table><thead><tr><th>When</th><th>What</th><th>Why</th></tr></thead><tbody>{log.rows.map((l) => <tr key={l.id}><td className="soft">{dateTime(l.createdAt, "Australia/Sydney")}</td><td>{l.action}</td><td>{String(l.detail.note ?? l.detail.reason ?? "")}</td></tr>)}</tbody></table></div>
        <Pages of={log.page} name="log" label="Decision log" at="log" query={query} />
      </section>
    </main>
  );
}
