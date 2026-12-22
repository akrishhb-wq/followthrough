import Link from "next/link";
import { redirect } from "next/navigation";
import { confirmPayment } from "@/server/enrolments";
import { ctx } from "@/server/session";

export const metadata = { title: "Payment" };

/** Where checkout returns to. The webhook does the same work, so closing this tab is safe. */
export default async function Paid({ searchParams }: PageProps<"/paid">) {
  const [c, { session }] = await Promise.all([ctx(), searchParams]);
  const paid = typeof session === "string" && c.payments ? await c.payments.paid(session).catch(() => null) : null;
  const enrolment = paid && (await confirmPayment(c, paid));
  if (enrolment) redirect(`/e/${enrolment.id}`);
  return (
    <main className="narrow stack">
      <h1>We&apos;re still confirming your payment</h1>
      <p>This usually takes a few seconds. Your challenge will show up on <Link href="/today">Today</Link> once it&apos;s done.</p>
    </main>
  );
}
