import Link from "next/link";
import { publish } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { PriceFields } from "@/components/price-fields";
import { RULES } from "@/lib/rules";
import { TEMPLATES } from "@/lib/templates";
import { addDays, localDate } from "@/lib/time";
import { ctx, requireUser } from "@/server/session";

export const metadata = { title: "New challenge" };

const ZONES = ["Australia/Sydney", "Australia/Melbourne", "Australia/Brisbane", "Australia/Adelaide", "Australia/Darwin", "Australia/Perth", "Australia/Hobart", "Pacific/Auckland"];

export default async function NewChallenge({ searchParams }: PageProps<"/creator/new">) {
  const user = await requireUser("/creator/new");
  const [c, query] = await Promise.all([ctx(), searchParams]);
  const template = TEMPLATES.find((t) => t.key === query.template) ?? TEMPLATES[0]!;
  const today = localDate(c.now(), ZONES[0]!);
  const paidOpen = Boolean(c.payments) && user.payoutsReady;
  return (
    <main className="narrow stack" style={{ gap: 32 }}>
      <header className="stack">
        <h1>New challenge</h1>
        <p>Start from a template and change anything. Once someone joins it&apos;s locked, so people get exactly what they joined for.</p>
        <nav aria-label="Templates" className="row">
          {TEMPLATES.map((t) => <Link key={t.key} href={`/creator/new?template=${t.key}`} aria-current={t === template ? "page" : undefined} style={{ fontWeight: t === template ? 750 : 450 }}>{t.title}</Link>)}
        </nav>
        {c.payments && !user.payoutsReady && <p className="note">To charge for this, <Link href="/creator">set up payouts</Link> first. Or run it free now.</p>}
      </header>
      {/* The key resets the fields when the template changes. */}
      <ActionForm key={template.key} action={publish} submit="Publish challenge" confirm="Publish? The dates, price and cash back can't be changed afterwards. The words can, until someone joins.">
        <label className="field">Title<input name="title" required maxLength={80} defaultValue={template.title} /></label>
        <label className="field">What is it?<textarea name="summary" required maxLength={400} defaultValue={template.summary} /><span className="hint">Say what people will do. Don&apos;t promise health, weight or income results.</span></label>
        <div className="cols">
          <label className="field">Length<select name="lengthDays" defaultValue={template.lengthDays}>{RULES.lengths.map((n) => <option key={n} value={n}>{n} days</option>)}</select></label>
          <label className="field">Day 1<input type="date" name="startDate" required min={addDays(today, 1)} max={addDays(today, 90)} defaultValue={addDays(today, 7)} /></label>
          <label className="field">Days change at midnight in<select name="timeZone" defaultValue={ZONES[0]}>{ZONES.map((z) => <option key={z} value={z}>{z.split("/")[1]}</option>)}</select></label>
        </div>

        <fieldset>
          <legend>Daily tasks</legend>
          {Array.from({ length: RULES.maxTasks }, (_, i) => {
            const t = template.tasks[i];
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
          <PriceFields feeBps={c.env.feeBps} paidOpen={paidOpen} />
          <label className="field">Something else for finishers<input name="reward" maxLength={200} placeholder="A live group call" /><span className="hint">Everyone sees this before they join.</span></label>
          <label className="field">How finishers claim it<textarea name="rewardDetail" maxLength={500} placeholder="A link or a code" /><span className="hint">Only finishers see this, once results are final.</span></label>
        </fieldset>

        <fieldset>
          <legend>Points perks</legend>
          <p className="soft">Optional. A day is worth 10 points and a full week adds 20.</p>
          {[0, 1].map((i) => (
            <details key={i}>
              <summary>Add a perk</summary>
              <div className="stack" role="group" aria-label={`Perk ${i + 1}`}>
                <label className="field">Perk<input name={`perk${i}`} maxLength={80} placeholder="10% off my course" /></label>
                <label className="field">Points needed<input name={`points${i}`} type="number" min={10} max={5000} defaultValue={90} /></label>
                <label className="field">How they claim it<input name={`detail${i}`} maxLength={500} placeholder="A link or a code" /></label>
              </div>
            </details>
          ))}
        </fieldset>
      </ActionForm>
    </main>
  );
}
