import { removeAccount } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { deletionBlocker } from "@/server/account";
import { ctx, currentUser, requireUser } from "@/server/session";

export const metadata = { title: "Delete my account" };

export default async function Delete({ searchParams }: PageProps<"/delete">) {
  if ((await searchParams).done && !(await currentUser())) {
    return (
      <main className="narrow stack">
        <h1>Your account is deleted</h1>
        <p>Any refund you&apos;re owed is on its way to your card.</p>
      </main>
    );
  }
  const user = await requireUser("/delete");
  const blocker = await deletionBlocker(await ctx(), user);
  return (
    <main className="narrow stack" style={{ gap: 28 }}>
      <h1>Delete my account</h1>
      {blocker ? <p className="note">{blocker}</p> : (
        <>
          <ul>
            <li>Your name, email, proof and photos are deleted. This can&apos;t be undone.</li>
            <li>You lose any rewards you&apos;ve unlocked.</li>
            <li>Paid challenges that haven&apos;t started are refunded.</li>
            <li>Payment records stay, without your name or email.</li>
          </ul>
          <p><a href="/api/export">Download your data first</a></p>
          <ActionForm action={removeAccount} submit="Delete my account">
            <label className="field">Type your email to confirm<input name="email" type="email" required autoComplete="off" /></label>
          </ActionForm>
        </>
      )}
    </main>
  );
}
