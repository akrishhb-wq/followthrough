import { and, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { pickedForAudit } from "@/lib/codeword";
import { split } from "@/lib/money";
import { progress } from "@/lib/progress";
import { RULES } from "@/lib/rules";
import { settleDecision, type SettleDecision } from "@/lib/settle";
import { dayNumber, endsAt, HOUR } from "@/lib/time";
import type { Ctx } from "./context";
import type { Db } from "./db";
import { queueResult } from "./emails";
import { appeals, challenges, checkins, emails, enrolments, interests, ledger, loginCodes, reviews, sessions, tasks, users, type Challenge, type Enrolment } from "./schema";

/** Gives one person all their money back and closes their place. Call inside a transaction. */
export async function refundEnrolment(tx: Db, enrolment: Enrolment, now: Date): Promise<boolean> {
  const [closed] = await tx
    .update(enrolments)
    .set({ status: "refunded", settledAt: now })
    .where(and(eq(enrolments.id, enrolment.id), ne(enrolments.status, "refunded"), isNull(enrolments.outcome)))
    .returning();
  if (!closed) return false;
  const [sale] = await tx.select().from(ledger).where(eq(ledger.key, `sale:${enrolment.id}`));
  if (sale && sale.amountCents > 0) {
    await tx.insert(ledger).values({ key: `refund:${enrolment.id}`, enrolmentId: enrolment.id, kind: "refund", amountCents: sale.amountCents, status: "pending" }).onConflictDoNothing();
  }
  return true;
}

/** Carries out money movements that have been decided. Safe to run at any time, and as often as you like. */
export async function runLedger(ctx: Ctx, limit = 200): Promise<{ done: number; failed: number }> {
  const result = { done: 0, failed: 0 };
  if (!ctx.payments) return result;
  const rows = await ctx.db
    .select({ entry: ledger, enrolment: enrolments, account: users.stripeAccountId })
    .from(ledger)
    .innerJoin(enrolments, eq(enrolments.id, ledger.enrolmentId))
    .innerJoin(challenges, eq(challenges.id, enrolments.challengeId))
    .innerJoin(users, eq(users.id, challenges.creatorId))
    .where(eq(ledger.status, "pending"))
    // Fewest attempts first, so one stuck row can't block the rest.
    .orderBy(ledger.attempts, ledger.createdAt)
    .limit(limit);
  for (const { entry, enrolment, account } of rows) {
    try {
      let reference: string;
      if (entry.kind === "creator_payout") {
        if (!account || !enrolment.chargeId) throw new Error("Creator payouts aren't set up");
        reference = await ctx.payments.payCreator({ key: entry.key, enrolmentId: enrolment.id, accountId: account, chargeId: enrolment.chargeId, amountCents: entry.amountCents });
      } else {
        if (!enrolment.paymentIntentId) throw new Error("No payment to refund");
        reference = await ctx.payments.refund({ key: entry.key, paymentIntentId: enrolment.paymentIntentId, amountCents: entry.amountCents });
      }
      await ctx.db.update(ledger).set({ status: "done", reference, doneAt: ctx.now(), error: null }).where(eq(ledger.key, entry.key));
      result.done++;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Money movement ${entry.key} failed and will be retried: ${message}`);
      await ctx.db.update(ledger).set({ attempts: sql`${ledger.attempts} + 1`, error: message.slice(0, 500) }).where(eq(ledger.key, entry.key));
      result.failed++;
    }
  }
  return result;
}

/** Proof nobody decided in time counts in the participant's favour, unless it was flagged. */
async function approveUndecided(ctx: Ctx, challenge: Challenge): Promise<void> {
  const mine = ctx.db.select({ id: enrolments.id }).from(enrolments).where(eq(enrolments.challengeId, challenge.id));
  await ctx.db
    .update(checkins)
    .set({ status: "approved", route: "timeout", reason: "Nobody reviewed this in time, so it counts.", decidedAt: ctx.now() })
    .where(and(eq(checkins.status, "pending"), inArray(checkins.enrolmentId, mine), sql`cardinality(${checkins.flags}) = 0`));
}

export async function settleEnrolment(ctx: Ctx, challenge: Challenge, enrolment: Enrolment, taskCount: number): Promise<SettleDecision> {
  const now = ctx.now();
  const [proof, openAppeals] = await Promise.all([
    ctx.db.select({ day: checkins.day, taskId: checkins.taskId, status: checkins.status, decidedAt: checkins.decidedAt }).from(checkins).where(eq(checkins.enrolmentId, enrolment.id)),
    ctx.db.select({ id: appeals.id }).from(appeals).where(and(eq(appeals.enrolmentId, enrolment.id), eq(appeals.status, "open"))),
  ]);
  const standing = progress({ lengthDays: challenge.lengthDays, taskCount, checkins: proof, today: dayNumber(challenge.startDate, challenge.timeZone, now) });
  const finished = standing.finished && enrolment.auditResult !== "failed";

  let auditReason = enrolment.auditReason;
  const over = now.getTime() >= endsAt(challenge).getTime() + RULES.reviewWindowHours * HOUR;
  if (over && finished && !auditReason && challenge.cashBackCents > 0 && pickedForAudit(ctx.env.secret, enrolment.id, RULES.auditRate)) {
    auditReason = "Picked at random for a check by hand";
    await ctx.db.update(enrolments).set({ auditReason }).where(eq(enrolments.id, enrolment.id));
  }

  const rejections = proof.filter((p) => p.status === "rejected" && p.decidedAt).map((p) => p.decidedAt!.getTime());
  const decision = settleDecision({
    now,
    endsAt: endsAt(challenge),
    finished,
    flaggedPending: proof.filter((p) => p.status === "pending").length,
    openAppeals: openAppeals.length,
    lastRejectionAt: rejections.length ? new Date(Math.max(...rejections)) : null,
    auditPending: Boolean(auditReason) && !enrolment.auditResult,
  });
  if (!decision.ready) return decision;

  await ctx.db.transaction(async (tx) => {
    const [claimed] = await tx
      .update(enrolments)
      .set({ outcome: finished ? "finished" : "missed", settledAt: now })
      .where(and(eq(enrolments.id, enrolment.id), eq(enrolments.status, "active"), isNull(enrolments.outcome)))
      .returning({ id: enrolments.id });
    if (!claimed) return;
    const amounts = split(challenge, finished);
    await queueResult(ctx, tx, { challenge, enrolment }, { finished, daysDone: standing.daysDone, cashBackCents: amounts.cashBackCents });
    if (challenge.priceCents === 0) return;
    const rows = [
      { key: `cash_back:${enrolment.id}`, kind: "cash_back" as const, amountCents: amounts.cashBackCents },
      { key: `creator_payout:${enrolment.id}`, kind: "creator_payout" as const, amountCents: amounts.creatorCents },
    ].filter((r) => r.amountCents > 0);
    if (rows.length) await tx.insert(ledger).values(rows.map((r) => ({ ...r, enrolmentId: enrolment.id, status: "pending" as const }))).onConflictDoNothing();
  });
  return decision;
}

/** The scheduled job: finalises results, moves money and clears out old data. */
export async function settleDue(ctx: Ctx): Promise<{ settled: number; waiting: number; done: number; failed: number }> {
  let settled = 0;
  let waiting = 0;
  const open = await ctx.db.select().from(challenges).where(eq(challenges.status, "open"));
  for (const challenge of open) {
    if (ctx.now().getTime() < endsAt(challenge).getTime() + RULES.reviewWindowHours * HOUR) continue;
    await approveUndecided(ctx, challenge);
    const [people, taskRows] = await Promise.all([
      ctx.db.select().from(enrolments).where(and(eq(enrolments.challengeId, challenge.id), eq(enrolments.status, "active"), isNull(enrolments.outcome))),
      ctx.db.select({ id: tasks.id }).from(tasks).where(eq(tasks.challengeId, challenge.id)),
    ]);
    let left = 0;
    for (const person of people) {
      const decision = await settleEnrolment(ctx, challenge, person, taskRows.length);
      if (decision.ready) settled++;
      else left++;
    }
    waiting += left;
    if (!left) await ctx.db.update(challenges).set({ status: "settled" }).where(and(eq(challenges.id, challenge.id), eq(challenges.status, "open")));
  }
  const money = await runLedger(ctx);
  await cleanUp(ctx);
  return { settled, waiting, ...money };
}

async function cleanUp(ctx: Ctx): Promise<void> {
  const now = ctx.now();
  const photoCutoff = new Date(now.getTime() - RULES.photoRetentionDays * 24 * HOUR);
  const old = ctx.db.select({ id: enrolments.id }).from(enrolments).where(and(isNotNull(enrolments.settledAt), lt(enrolments.settledAt, photoCutoff)));
  await ctx.db.update(checkins).set({ photo: null }).where(and(isNotNull(checkins.photo), inArray(checkins.enrolmentId, old)));
  await ctx.db.delete(loginCodes).where(lt(loginCodes.createdAt, new Date(now.getTime() - 24 * HOUR)));
  await ctx.db.delete(sessions).where(lt(sessions.expiresAt, now));
  await ctx.db.delete(emails).where(lt(emails.createdAt, photoCutoff));
  await ctx.db.delete(interests).where(lt(interests.createdAt, new Date(now.getTime() - RULES.interestDays * 24 * HOUR)));
  // Unfinished checkouts, once Stripe can no longer complete them.
  await ctx.db.delete(enrolments).where(and(eq(enrolments.status, "pending_payment"), lt(enrolments.createdAt, new Date(now.getTime() - 48 * HOUR))));
  // The same for people who deleted their account while a checkout was open. Without a payment there's nothing to keep.
  const gone = ctx.db.select({ id: users.id }).from(users).where(lt(users.deletedAt, new Date(now.getTime() - 48 * HOUR)));
  await ctx.db.delete(enrolments).where(and(eq(enrolments.status, "refunded"), inArray(enrolments.userId, gone), sql`not exists (select 1 from ${ledger} where ${ledger.enrolmentId} = ${enrolments.id})`));
  await ctx.db.delete(reviews).where(and(isNull(reviews.verdict), or(...["approved", "rejected"].map((s) => sql`exists (select 1 from ${checkins} where ${checkins.id} = ${reviews.checkinId} and ${checkins.status} = ${s})`))));
}
