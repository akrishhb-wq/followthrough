import Link from "next/link";
import { notFound } from "next/navigation";
import { saveWords } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { canEditWords, challengeWords } from "@/server/challenges";
import { UserError } from "@/server/errors";
import { ctx, requireUser } from "@/server/session";

export const metadata = { title: "Edit the words" };

export default async function EditWords({ params }: PageProps<"/creator/[id]/edit">) {
  const { id } = await params;
  const user = await requireUser(`/creator/${id}/edit`);
  const c = await ctx();
  const { challenge, tasks, perks } = await challengeWords(c, user, id).catch((error: unknown) => {
    if (error instanceof UserError) notFound();
    throw error;
  });
  if (!(await canEditWords(c, challenge))) {
    return (
      <main className="narrow stack">
        <h1>The words are locked</h1>
        <p>People get exactly what they joined for, so this can&apos;t change now.</p>
        <p><Link href={`/creator/${id}`}>Back to the dashboard</Link></p>
      </main>
    );
  }
  return (
    <main className="narrow stack" style={{ gap: 32 }}>
      <header className="stack">
        <h1>Edit the words</h1>
        <p>You can do this until someone joins. The dates, places, price and cash back stay as they are.</p>
      </header>
      <ActionForm action={saveWords} submit="Save">
        <input type="hidden" name="id" value={id} />
        <label className="field">Title<input name="title" required maxLength={80} defaultValue={challenge.title} /></label>
        <label className="field">What is it?<textarea name="summary" required maxLength={400} defaultValue={challenge.summary} /></label>
        <fieldset>
          <legend>Daily tasks</legend>
          {tasks.map((t, i) => (
            <div key={t.id} className="stack" role="group" aria-label={`Task ${i + 1}`}>
              <input type="hidden" name="taskId" value={t.id} />
              <label className="field">Task<input name="taskTitle" required maxLength={80} defaultValue={t.title} /></label>
              <label className="field">What should the {t.proof === "photo" ? "photo" : "writing"} show?<input name="guide" required maxLength={200} defaultValue={t.guide} /></label>
            </div>
          ))}
        </fieldset>
        <fieldset>
          <legend>Reward</legend>
          <label className="field">Something {challenge.cashBackCents ? "else " : ""}for finishers<input name="reward" maxLength={200} defaultValue={challenge.reward} /><span className="hint">Everyone sees this before they join.</span></label>
          <label className="field">How finishers claim it<textarea name="rewardDetail" maxLength={500} defaultValue={challenge.rewardDetail} /><span className="hint">Only finishers see this, once results are final.</span></label>
        </fieldset>
        {perks.length > 0 && (
          <fieldset>
            <legend>Points perks</legend>
            {perks.map((p, i) => (
              <div key={p.id} className="stack" role="group" aria-label={`Perk ${i + 1}`}>
                <input type="hidden" name="perkId" value={p.id} />
                <label className="field">Perk at {p.points} points<input name="perkTitle" required maxLength={80} defaultValue={p.title} /></label>
                <label className="field">How they claim it<input name="detail" required maxLength={500} defaultValue={p.detail} /></label>
              </div>
            ))}
          </fieldset>
        )}
      </ActionForm>
    </main>
  );
}
