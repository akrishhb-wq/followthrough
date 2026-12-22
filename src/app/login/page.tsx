import { redirect } from "next/navigation";
import { currentUser, safePath } from "@/server/session";
import { LoginForm } from "./form";

export const metadata = { title: "Sign in" };

export default async function Login({ searchParams }: PageProps<"/login">) {
  const next = safePath((await searchParams).next);
  if (await currentUser()) redirect(next);
  return (
    <main className="narrow stack" style={{ gap: 24 }}>
      <h1>Sign in</h1>
      <p>New here? The same code creates your account.</p>
      <LoginForm next={next} />
    </main>
  );
}
