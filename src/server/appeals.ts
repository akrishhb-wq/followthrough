import { and, asc, count, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { paged } from "@/lib/paging";
import { dayNumber } from "@/lib/time";
import { isAdmin } from "./auth";
import { appealDeadline } from "./checkins";
import type { Ctx } from "./context";
import { queueAppealDecided } from "./emails";
import { mine } from "./enrolments";
import { need } from "./errors";
import { appeals, auditLog, challenges, checkins, enrolments, ledger, tasks, users, type User } from "./schema";
import { refundEnrolment, runLedger } from "./settlement";

export async function appealProof(ctx: Ctx, user: User, checkinId: string, reason: string): Promise<void> {
  const [proof] = await ctx.db.select().from(checkins).where(eq(checkins.id, checkinId));
  const row = proof && (await mine(ctx, user, proof.enrolmentId));
  need(proof && row, "That proof isn't yours.");
  need(proof.status === "rejected" && proof.decidedAt, "Only a rejected proof can be appealed.");
  need(ctx.now() <= appealDeadline(proof.decidedAt), "The 72 hours to appeal have passed.");
  need(row.enrolment.status === "active" && !row.enrolment.outcome, "This result is already final.");
  need(reason.trim().length >= 10, "Tell us what happened in a sentence or two.");
  const [saved] = await ctx.db.insert(appeals).values({ enrolmentId: proof.enrolmentId, checkinId, kind: "checkin", reason: reason.trim().slice(0, 1000), createdAt: ctx.now() }).onConflictDoNothing().returning();
  need(saved, "You've already appealed this one. The decision is final.");
}

export async function requestRefund(ctx: Ctx, user: User, enrolmentId: string, reason: string): Promise<void> {
  const row = await mine(ctx, user, enrolmentId);
  need(row && row.enrolment.status === "active", "You're not in this challenge.");
  need(row.challenge.priceCents > 0, "This challenge was free.");
  need(!row.enrolment.outcome, `This result is final. Email ${ctx.env.supportEmail ?? "support"} and a person will help.`);
  need(dayNumber(row.challenge.startDate, row.challenge.timeZone, ctx.now()) >= 1, "You can leave with a full refund until day 1.");
  need(reason.trim().length >= 10, "Tell us what went wrong in a sentence or two.");
  await ctx.db.transaction(async (tx) => {
    await tx.select({ id: enrolments.id }).from(enrolments).where(eq(enrolments.id, enrolmentId)).for("update");
    const [open] = await tx.select({ id: appeals.id }).from(appeals).where(and(eq(appeals.enrolmentId, enrolmentId), eq(appeals.kind, "refund"), eq(appeals.status, "open")));
    need(!open, "You've already asked. A person will reply soon.");
    await tx.insert(appeals).values({ enrolmentId, kind: "refund", reason: reason.trim().slice(0, 1000), createdAt: ctx.now() });
  });
}

/**
 * Decided by the platform, never the creator: the creator pays the reward, so they
 * can't be the one who rules on whether it was earned.
 */
export async function decideAppeal(ctx: Ctx, admin: User, appealId: string, uphold: boolean, note: string): Promise<void> {
  need(isAdmin(ctx, admin), "Admins only.");
  need(note.trim().length >= 5, "Write a short reason. The person will see it.");
  await ctx.db.transaction(async (tx) => {
    const [appeal] = await tx.update(appeals).set({ status: uphold ? "upheld" : "declined", decision: note.trim().slice(0, 1000), decidedAt: ctx.now() }).where(and(eq(appeals.id, appealId), eq(appeals.status, "open"))).returning();
    need(appeal, "This appeal has already been decided.");
    const [about] = await tx.select({ enrolment: enrolments, challenge: challenges, day: checkins.day }).from(enrolments).innerJoin(challenges, eq(challenges.id, enrolments.challengeId)).leftJoin(checkins, eq(checkins.id, sql`${appeal.checkinId}`)).where(eq(enrolments.id, appeal.enrolmentId));
    if (uphold && appeal.kind === "checkin") {
      await tx.update(checkins).set({ status: "approved", route: "appeal", reason: "Approved on appeal.", decidedAt: ctx.now() }).where(eq(checkins.id, appeal.checkinId!));
    }
    if (uphold && appeal.kind === "refund") {
      need(await refundEnrolment(tx, about!.enrolment, ctx.now()), "This result is already final, so refund it in Stripe.");
    }
    // If the challenge was called off while this waited, they already have their money back.
    if (about!.enrolment.status === "active") await queueAppealDecided(ctx, tx, about!, { id: appeal.id, kind: appeal.kind, upheld: uphold, note, day: about!.day });
    await tx.insert(auditLog).values({ actorId: admin.id, action: `appeal.${uphold ? "upheld" : "declined"}`, subjectId: appealId, detail: { kind: appeal.kind, note: note.trim() } });
  });
  await runLedger(ctx);
}

export async function decideAudit(ctx: Ctx, admin: User, enrolmentId: string, passed: boolean, note: string): Promise<void> {
  need(isAdmin(ctx, admin), "Admins only.");
  need(passed || note.trim().length >= 5, "Write a short reason. The person will see it.");
  await ctx.db.transaction(async (tx) => {
    const [done] = await tx.update(enrolments).set({ auditResult: passed ? "passed" : "failed", auditNote: note.trim().slice(0, 1000) || null }).where(and(eq(enrolments.id, enrolmentId), isNotNull(enrolments.auditReason), isNull(enrolments.auditResult), isNull(enrolments.outcome))).returning();
    need(done, "This check has already been done.");
    await tx.insert(auditLog).values({ actorId: admin.id, action: `audit.${passed ? "passed" : "failed"}`, subjectId: enrolmentId, detail: { note: note.trim() } });
  });
}

const ADMIN_PAGE = 25;

export async function adminQueue(ctx: Ctx, admin: User, asked: { appeals?: unknown; checks?: unknown; money?: unknown } = {}) {
  need(isAdmin(ctx, admin), "Admins only.");
  const toCheck = and(eq(enrolments.status, "active"), isNotNull(enrolments.auditReason), isNull(enrolments.auditResult), isNull(enrolments.outcome));
  const notMoved = and(eq(ledger.status, "pending"), sql`${ledger.attempts} > 0`);
  const [[openCount], [checkCount], [moneyCount]] = await Promise.all([
    ctx.db.select({ n: count() }).from(appeals).where(eq(appeals.status, "open")),
    ctx.db.select({ n: count() }).from(enrolments).where(toCheck),
    ctx.db.select({ n: count() }).from(ledger).where(notMoved),
  ]);
  const [appealPage, checkPage, moneyPage] = [paged(asked.appeals, openCount!.n, ADMIN_PAGE), paged(asked.checks, checkCount!.n, ADMIN_PAGE), paged(asked.money, moneyCount!.n, ADMIN_PAGE)];
  const [open, audits, stuck] = await Promise.all([
    ctx.db
      .select({ appeal: appeals, name: users.name, email: users.email, challenge: challenges.title, priceCents: challenges.priceCents, task: tasks.title, proof: { id: checkins.id, day: checkins.day, note: checkins.note, codeWord: checkins.codeWord, reason: checkins.reason, hasPhoto: sql<boolean>`${checkins.photo} is not null` } })
      .from(appeals)
      .innerJoin(enrolments, eq(enrolments.id, appeals.enrolmentId))
      .innerJoin(users, eq(users.id, enrolments.userId))
      .innerJoin(challenges, eq(challenges.id, enrolments.challengeId))
      .leftJoin(checkins, eq(checkins.id, appeals.checkinId))
      .leftJoin(tasks, eq(tasks.id, checkins.taskId))
      .where(eq(appeals.status, "open"))
      .orderBy(asc(appeals.createdAt), asc(appeals.id))
      .limit(appealPage.size)
      .offset(appealPage.skip),
    ctx.db
      .select({ id: enrolments.id, reason: enrolments.auditReason, name: users.name, challenge: challenges.title, cashBackCents: challenges.cashBackCents, proofIds: sql<string[]>`array(select ${checkins.id} from ${checkins} where ${checkins.enrolmentId} = ${enrolments.id} and ${checkins.photo} is not null order by ${checkins.day})` })
      .from(enrolments)
      .innerJoin(users, eq(users.id, enrolments.userId))
      .innerJoin(challenges, eq(challenges.id, enrolments.challengeId))
      .where(toCheck)
      .orderBy(asc(enrolments.createdAt), asc(enrolments.id))
      .limit(checkPage.size)
      .offset(checkPage.skip),
    ctx.db.select().from(ledger).where(notMoved).orderBy(asc(ledger.createdAt), asc(ledger.key)).limit(moneyPage.size).offset(moneyPage.skip),
  ]);
  return { appeals: open, appealPage, audits, checkPage, stuck, moneyPage };
}
