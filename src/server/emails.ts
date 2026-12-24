import { and, asc, eq, isNull, lt, lte, sql } from "drizzle-orm";
import { deadline, money, oneLine, plural } from "@/lib/format";
import { HOUR } from "@/lib/time";
import type { Ctx } from "./context";
import type { Db } from "./db";
import { emails, users, type Challenge, type Enrolment } from "./schema";

/** Stop in time for a scheduled job's own limit of five minutes. */
export const JOB_MS = 240_000;
/** Hourly tries for a day. After that the address is probably wrong. */
export const MAX_TRIES = 24;
/** How long one run has to send an email before another may try. Longer than any run can last. */
const CLAIM_MS = HOUR / 4;

/** Everything here is about someone's own result or money, so turning off daily reminders doesn't stop it. */
async function queue(tx: Db, now: Date, to: { key: string; enrolment: Enrolment }, subject: string, write: (zone: string | null) => (string | false)[], appUrl: string) {
  const [user] = await tx.select({ name: users.name, timeZone: users.timeZone }).from(users).where(eq(users.id, to.enrolment.userId));
  const text = [`Hi ${oneLine(user!.name)},`, ...write(user!.timeZone).filter(Boolean), `${appUrl}/e/${to.enrolment.id}`].join("\n\n");
  await tx.insert(emails).values({ key: to.key, userId: to.enrolment.userId, subject, text, sendAfter: now, createdAt: now }).onConflictDoNothing();
}

type About = { challenge: Challenge; enrolment: Enrolment };
const onItsWay = (cents: number, where: string) => `${money(cents)} is on its way ${where}. Banks can take up to 10 days to show it.`;

/** Call these inside the transaction that makes the decision, so there's never one without the other. */
export async function queueRejected(
  ctx: Ctx,
  tx: Db,
  { challenge, enrolment }: About,
  proof: { id: string; day: number; attempts: number; reason: string; task: string; retryBy: Date | null; appealBy: Date | null },
): Promise<void> {
  await queue(tx, ctx.now(), { key: `rejected:${proof.id}:${proof.attempts}`, enrolment }, `Day ${proof.day} wasn't accepted: ${oneLine(challenge.title)}`, (zone) => [
    `Your day ${proof.day} proof for "${oneLine(proof.task)}" wasn't accepted.\nReason: ${oneLine(proof.reason)}`,
    proof.retryBy !== null && `Send it again by ${deadline(proof.retryBy, zone ?? challenge.timeZone)}.`,
    proof.appealBy !== null && `${proof.retryBy ? "Or appeal" : "Appeal"} by ${deadline(proof.appealBy, zone ?? challenge.timeZone)}. Someone other than the creator decides.`,
  ], ctx.env.appUrl);
}

export async function queueAppealDecided(
  ctx: Ctx,
  tx: Db,
  { challenge, enrolment }: About,
  appeal: { id: string; kind: "checkin" | "refund"; upheld: boolean; note: string; day: number | null },
): Promise<void> {
  const refund = appeal.kind === "refund";
  const result = appeal.upheld
    ? refund ? onItsWay(challenge.priceCents, "back to your card") : `Day ${appeal.day} now counts.`
    : refund ? "We can't refund this one." : `Day ${appeal.day} still doesn't count. This decision is final.`;
  await queue(tx, ctx.now(), { key: `appeal:${appeal.id}`, enrolment }, `${refund ? "Refund request" : "Appeal"} ${appeal.upheld ? "approved" : "declined"}: ${oneLine(challenge.title)}`, () => [
    `${result}\nReason: ${oneLine(appeal.note)}`,
  ], ctx.env.appUrl);
}

export async function queueResult(ctx: Ctx, tx: Db, { challenge, enrolment }: About, result: { finished: boolean; daysDone: number; cashBackCents: number }): Promise<void> {
  const title = oneLine(challenge.title);
  await queue(tx, ctx.now(), { key: `result:${enrolment.id}`, enrolment }, result.finished ? `You finished: ${title}` : `Your result: ${title}`, () =>
    result.finished
      ? [
          `You finished ${title}.`,
          result.cashBackCents > 0 && onItsWay(result.cashBackCents, "to the card you paid with"),
          // Only what was promised to everyone. The link or code itself stays behind sign in.
          challenge.reward !== "" && `Your reward: ${oneLine(challenge.reward)}`,
        ]
      : [
          `${title} is over. You did ${plural(result.daysDone, "day")} of ${challenge.lengthDays}.`,
          enrolment.auditResult === "failed" && `Your result didn't pass a check by hand.\nReason: ${oneLine(enrolment.auditNote ?? "")}`,
        ], ctx.env.appUrl);
}

/** Sends whatever is waiting. Safe to run at any time, and by several jobs at once. */
export async function sendEmails(ctx: Ctx, stopAt = Date.now() + JOB_MS): Promise<{ sent: number; failed: number }> {
  const result = { sent: 0, failed: 0 };
  while (Date.now() < stopAt) {
    const now = ctx.now();
    const next = ctx.db
      .select({ key: emails.key })
      .from(emails)
      .where(and(isNull(emails.sentAt), lte(emails.sendAfter, now), lt(emails.attempts, MAX_TRIES)))
      .orderBy(asc(emails.sendAfter))
      .limit(1)
      .for("update", { skipLocked: true });
    // Claim before sending. If this run dies, the claim runs out and a later one tries again under the same key.
    const [email] = await ctx.db
      .update(emails)
      .set({ attempts: sql`${emails.attempts} + 1`, sendAfter: new Date(now.getTime() + CLAIM_MS) })
      .where(sql`${emails.key} = (${next})`)
      .returning();
    if (!email) break;
    try {
      const [user] = await ctx.db.select({ email: users.email }).from(users).where(eq(users.id, email.userId));
      await ctx.mail({ to: user!.email, subject: email.subject, text: email.text, key: email.key });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Email ${email.key} failed${email.attempts < MAX_TRIES ? " and will be retried" : " for the last time"}: ${message}`);
      result.failed++;
      continue;
    }
    await ctx.db.update(emails).set({ sentAt: ctx.now() }).where(eq(emails.key, email.key));
    result.sent++;
  }
  return result;
}
