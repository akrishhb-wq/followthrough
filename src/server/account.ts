import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { dateTime } from "@/lib/format";
import { dayNumber } from "@/lib/time";
import { cleanEmail } from "./auth";
import { reviewsClose } from "./checkins";
import type { Ctx } from "./context";
import type { Db } from "./db";
import { need } from "./errors";
import { appeals, auditLog, challenges, checkins, emails, enrolments, interests, ledger, nudges, reviews, sessions, users, type User } from "./schema";
import { refundEnrolment, runLedger } from "./settlement";

const joinedBy = (db: Db, user: User) => db.select({ enrolment: enrolments, challenge: challenges }).from(enrolments).innerJoin(challenges, eq(challenges.id, enrolments.challengeId)).where(eq(enrolments.userId, user.id));

/** Why this account can't be deleted yet, or null. Both reasons are about money or people who are still waiting on a result. */
export async function deletionBlocker(ctx: Ctx, user: User, db: Db = ctx.db): Promise<string | null> {
  const [running] = await db.select({ title: challenges.title }).from(challenges).where(and(eq(challenges.creatorId, user.id), eq(challenges.status, "open"))).limit(1);
  if (running) return `You're still running “${running.title}”. Cancel it, or wait until its results are final.`;
  // Deleting now would give up cash back they may have earned, so the result comes first.
  const undecided = (await joinedBy(db, user)).find(({ enrolment: e, challenge: c }) => c.priceCents > 0 && e.status === "active" && !e.outcome && dayNumber(c.startDate, c.timeZone, ctx.now()) >= 1);
  if (!undecided) return null;
  const { challenge } = undecided;
  return `You paid for “${challenge.title}” and its result isn't final. Results are due after ${dateTime(reviewsClose(challenge), user.timeZone ?? challenge.timeZone)}.`;
}

/**
 * Deletes everything about someone except what explains a payment: the place they paid for, the money
 * that moved, and which days counted. The account row stays without a name or email, because those point to it.
 */
export async function deleteAccount(ctx: Ctx, user: User, typedEmail: string): Promise<void> {
  need(cleanEmail(typedEmail) === user.email, "That isn't the email for this account.");
  const now = ctx.now();
  await ctx.db.transaction(async (tx) => {
    // Places first, then the person: the same order settling a result takes them in.
    await tx.select({ id: enrolments.id }).from(enrolments).where(eq(enrolments.userId, user.id)).orderBy(enrolments.id).for("update");
    const [account] = await tx.select().from(users).where(and(eq(users.id, user.id), isNull(users.deletedAt))).for("update");
    need(account, "This account has already been deleted.");
    const blocker = await deletionBlocker(ctx, account, tx);
    need(!blocker, blocker ?? "");

    const joined = await joinedBy(tx, user);
    const free = joined.filter((j) => j.challenge.priceCents === 0).map((j) => j.enrolment.id);
    const paid = joined.filter((j) => j.challenge.priceCents > 0);
    const paidIds = paid.map((j) => j.enrolment.id);
    // Only places that haven't started get here. A checkout still open in another tab is refunded if it's paid.
    for (const { enrolment } of paid) await refundEnrolment(tx, enrolment, now);
    await tx.delete(enrolments).where(inArray(enrolments.id, free));
    await tx.delete(appeals).where(inArray(appeals.enrolmentId, paidIds));
    await tx.delete(checkins).where(inArray(checkins.enrolmentId, paid.filter((j) => !j.enrolment.outcome).map((j) => j.enrolment.id)));
    await tx.update(checkins).set({ photo: null, photoHash: null, note: null, codeWord: "", reason: "", flags: [], aiConfidence: null }).where(inArray(checkins.enrolmentId, paidIds));
    // A failed check by hand is why a reward wasn't paid, so that result stays. What was written about it doesn't.
    await tx.update(enrolments).set({ shared: false, cardFingerprint: null, auditReason: null, auditNote: null }).where(inArray(enrolments.id, paidIds));

    // Proof this person was asked to check goes to the creator, so nobody is left waiting for their vote.
    const asked = tx.select({ id: reviews.checkinId }).from(reviews).where(eq(reviews.reviewerId, user.id));
    const waiting = await tx.select({ id: checkins.id }).from(checkins).where(and(eq(checkins.status, "pending"), eq(checkins.route, "peers"), inArray(checkins.id, asked))).orderBy(checkins.id).for("update");
    await tx.update(checkins).set({ route: "creator" }).where(inArray(checkins.id, waiting.map((w) => w.id)));
    await tx.delete(reviews).where(eq(reviews.reviewerId, user.id));

    // Challenges other people joined stay, because the people in them still have results and rewards there.
    const mine = tx.select({ id: challenges.id }).from(challenges).where(eq(challenges.creatorId, user.id));
    // Theirs, and the lists for challenges that now can't run again.
    await tx.delete(interests).where(or(eq(interests.userId, user.id), inArray(interests.challengeId, mine)));
    await tx.delete(nudges).where(inArray(nudges.challengeId, mine));
    await tx.delete(challenges).where(and(eq(challenges.creatorId, user.id), sql`not exists (select 1 from ${enrolments} where ${enrolments.challengeId} = ${challenges.id})`));
    const [sold] = await tx.select({ key: ledger.key }).from(ledger).innerJoin(enrolments, eq(enrolments.id, ledger.enrolmentId)).innerJoin(challenges, eq(challenges.id, enrolments.challengeId)).where(eq(challenges.creatorId, user.id)).limit(1);

    await tx.delete(emails).where(eq(emails.userId, user.id));
    await tx.delete(sessions).where(eq(sessions.userId, user.id));
    await tx
      .update(users)
      // No @ in the address, so nobody can ever ask for a sign in code for it.
      .set({ email: `deleted:${user.id}`, name: "Deleted account", timeZone: null, reminders: false, remindedOn: null, payoutsReady: false, deletedAt: now, stripeAccountId: sold ? account.stripeAccountId : null })
      .where(eq(users.id, user.id));
    await tx.insert(auditLog).values({ actorId: user.id, action: "account.deleted", subjectId: user.id, createdAt: now });
  });
  await runLedger(ctx);
}
