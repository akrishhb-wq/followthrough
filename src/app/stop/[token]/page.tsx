import type { Metadata } from "next";
import Link from "next/link";
import { stopReminders } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { userForStopToken } from "@/server/reminders";
import { ctx } from "@/server/session";

export const metadata: Metadata = { title: "Reminders", robots: { index: false }, referrer: "no-referrer" };

export default async function Stop({ params }: PageProps<"/stop/[token]">) {
  const { token } = await params;
  const user = await userForStopToken(await ctx(), token);
  return (
    <main className="narrow stack" style={{ gap: 24 }}>
      <h1>Daily reminders</h1>
      {!user ? (
        <p>That link doesn&apos;t work. You can turn reminders off on <Link href="/today">Today</Link>.</p>
      ) : user.reminders ? (
        <ActionForm action={stopReminders} submit="Stop reminders"><input type="hidden" name="token" value={token} /></ActionForm>
      ) : (
        <p role="status">They&apos;re off. You can turn them back on from <Link href="/today">Today</Link>.</p>
      )}
    </main>
  );
}
