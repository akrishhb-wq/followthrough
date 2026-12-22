import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { currentUser, safePath } from "@/server/session";
import { saveName } from "../actions";

export const metadata = { title: "Your name" };

export default async function Welcome({ searchParams }: PageProps<"/welcome">) {
  const user = await currentUser();
  if (!user) redirect("/login");
  return (
    <main className="narrow stack" style={{ gap: 24 }}>
      <h1>What should we call you?</h1>
      <ActionForm action={saveName} submit="Continue">
        <input type="hidden" name="next" value={safePath((await searchParams).next)} />
        <label className="field">
          Name
          <input name="name" autoComplete="nickname" required minLength={2} maxLength={40} defaultValue={user.name} />
          <span className="hint">Other people in your challenges will see this.</span>
        </label>
      </ActionForm>
    </main>
  );
}
