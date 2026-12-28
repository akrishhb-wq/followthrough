import { ActionForm } from "./action-form";
import type { ActionResult } from "@/app/actions";

type Action = (form: FormData) => Promise<ActionResult>;

export function Evidence({ id, hasPhoto, note, codeWord }: { id: string; hasPhoto: boolean; note: string | null; codeWord: string }) {
  return (
    <>
      {hasPhoto && (
        <>
          <p>The photo should show: <strong>{codeWord}</strong></p>
          {/* eslint-disable-next-line @next/next/no-img-element -- private, so it must skip the shared image cache */}
          <img className="shot" src={`/api/photo/${id}`} alt="Proof photo" loading="lazy" />
        </>
      )}
      {note && <blockquote>{note}</blockquote>}
    </>
  );
}

export function Decide({ id, action, field, yes = "Approve", no = "Reject", about, optional }: { id: string; action: Action; field?: string; yes?: string; no?: string; about: string; optional?: boolean }) {
  return (
    <div className={field ? "verdict" : "row"}>
      <ActionForm action={action} submit={yes} about={about} className={field && !optional ? "inline" : undefined}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="verdict" value="approve" />
        {field && !optional && <label className="field"><span className="sr">Reason</span><input name={field} required minLength={5} maxLength={300} placeholder="Why, in a few words" /></label>}
      </ActionForm>
      <ActionForm action={action} submit={no} about={about} plain className={field ? "inline" : undefined}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="verdict" value="reject" />
        {field && <label className="field"><span className="sr">Reason</span><input name={field} required minLength={5} maxLength={300} placeholder="Why, in a few words" /></label>}
      </ActionForm>
    </div>
  );
}
