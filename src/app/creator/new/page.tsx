import Link from "next/link";
import { notFound } from "next/navigation";
import { publish } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { PriceFields } from "@/components/price-fields";
import { RULES } from "@/lib/rules";
import { TEMPLATES } from "@/lib/templates";
import { addDays, localDate } from "@/lib/time";
import { challengeToCopy } from "@/server/challenges";
import { UserError } from "@/server/errors";
import { ctx, requireUser } from "@/server/session";

export const metadata = { title: "New challenge" };

const ZONES = ["Australia/Sydney", "Australia/Melbourne", "Australia/Brisbane", "Australia/Adelaide", "Australia/Darwin", "Australia/Perth", "Australia/Hobart", "Pacific/Auckland"];

export default async function NewChallenge({ searchParams }: PageProps<"/creator/new">) {
  const [c, query] = await Promise.all([ctx(), searchParams]);
  const from = typeof query.from === "string" ? query.from : null;
  const user = await requireUser(from ? `/creator/new?from=${encodeURIComponent(from)}` : "/creator/new");
  const copy = from
    ? await challengeToCopy(c, user, from).catch((error: unknown) => {
        if (error instanceof UserError) notFound();
        throw error;
      })
    : null;
  const template = TEMPLATES.find((t) => t.key === query.template) ?? TEMPLATES[0]!;
  const start = copy ?? { ...template, timeZone: ZONES[0]!, places: null, reward: "", rewardDetail: "", perks: [] };
  const zones = ZONES.includes(start.timeZone) ? ZONES : [start.timeZone, ...ZONES];
  const today = localDate(c.now(), start.timeZone);
  const paidOpen = Boolean(c.payments) && user.payoutsReady;
  return (
    <main className="narrow stack" style={{ gap: 32 }}>
      <header className="stack">
        <h1>{copy ? "Run it again" : "New challenge"}</h1>
        <p>{copy ? "This is a copy, so change anything." : "Start from a template and change anything."} Publishing locks everything but the words, and those lock once someone joins.</p>
        {!copy && (
          <nav aria-label="Templates" className="row">
            {TEMPLATES.map((t) => <Link key={t.key} href={`/creator/new?template=${t.key}`} aria-current={t === template ? "page" : undefined} style={{ fontWeight: t === template ? 750 : 450 }}>{t.title}</Link>)}
          </nav>
        )}
        {c.payments && !user.payoutsReady && <p className="note">To charge for this, <Link href="/creator">set up payouts</Link> first. Or run it free now.</p>}
      </header>
      {/* The key resets the fields when the starting point changes. */}
      <ActionForm key={start.key} action={publish} submit="Publish challenge" confirm="Publish? The dates, places, price and cash back can't be changed afterwards. The words can, until someone joins.">
        {from && <input type="hidden" name="from" value={from} />}
        <label className="field">Title<input name="title" required maxLength={80} defaultValue={start.title} /></label>
        <label className="field">What is it?<textarea name="summary" required maxLength={400} defaultValue={start.summary} /><span className="hint">Say what people will do. Don&apos;t promise health, weight or income results.</span></label>
        <div className="cols">
          <label className="field">Length<select name="lengthDays" defaultValue={start.lengthDays}>{RULES.lengths.map((n) => <option key={n} value={n}>{n} days</option>)}</select></label>
          <label className="field">Day 1<input type="date" name="startDate" required min={addDays(today, 1)} max={addDays(today, 90)} defaultValue={addDays(today, 7)} /></label>
          <label className="field">Days change at midnight in<select name="timeZone" defaultValue={start.timeZone}>{zones.map((z) => <option key={z} value={z}>{z.split("/").pop()!.replaceAll("_", " ")}</option>)}</select></label>
          <label className="field">Places<input name="places" type="number" inputMode="numeric" min={1} max={RULES.maxPlaces} defaultValue={start.places ?? undefined} /><span className="hint">Leave empty for no limit.</span></label>
        </div>

        <fieldset>
          <legend>Daily tasks</legend>
          {Array.from({ length: RULES.maxTasks }, (_, i) => {
            const t = start.tasks[i];
            const fields = (
              <div className="stack" role="group" aria-label={`Task ${i + 1}`}>
                <label className="field">Task<input name={`task${i}`} required={i === 0} maxLength={80} defaultValue={t?.title} /></label>
                <label className="field">Proof<select name={`proof${i}`} defaultValue={t?.proof ?? "photo"}><option value="photo">Photo</option><option value="note">A few written sentences</option></select></label>
                <label className="field">What should the proof show?<input name={`guide${i}`} required={i === 0} maxLength={200} defaultValue={t?.guide} /></label>
              </div>
            );
            return t ? <div key={i}>{fields}</div> : <details key={i}><summary>Add another daily task</summary>{fields}</details>;
          })}
        </fieldset>

        <fieldset>
          <legend>Price and reward</legend>
          <PriceFields feeBps={c.env.feeBps} paidOpen={paidOpen} start={copy ?? undefined} />
          <label className="field">Something else for finishers<input name="reward" maxLength={200} defaultValue={start.reward} placeholder="A live group call" /><span className="hint">Everyone sees this before they join.</span></label>
          <label className="field">How finishers claim it<textarea name="rewardDetail" maxLength={500} defaultValue={start.rewardDetail} placeholder="A link or a code" /><span className="hint">Only finishers see this, once results are final.</span></label>
        </fieldset>

        <fieldset>
          <legend>Points perks</legend>
          <p className="soft">Optional. A day is worth 10 points and a full week adds 20.</p>
          {Array.from({ length: Math.max(2, start.perks.length) }, (_, i) => {
            const p = start.perks[i];
            return (
              <details key={i} open={Boolean(p)}>
                <summary>{p ? `Perk ${i + 1}` : "Add a perk"}</summary>
                <div className="stack" role="group" aria-label={`Perk ${i + 1}`}>
                  <label className="field">Perk<input name={`perk${i}`} maxLength={80} placeholder="10% off my course" defaultValue={p?.title} /></label>
                  <label className="field">Points needed<input name={`points${i}`} type="number" min={10} max={5000} defaultValue={p?.points ?? 90} /></label>
                  <label className="field">How they claim it<input name={`detail${i}`} maxLength={500} placeholder="A link or a code" defaultValue={p?.detail} /></label>
                </div>
              </details>
            );
          })}
        </fieldset>
      </ActionForm>
    </main>
  );
}
