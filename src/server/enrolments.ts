import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { POINTS } from "@/lib/rules";
import { progress, type Progress } from "@/lib/progress";
import { dayNumber } from "@/lib/time";
import { stillHere } from "./auth";
import type { Ctx } from "./context";
import type { Db } from "./db";
import { need } from "./errors";
import { joinable, placesLeft, wordsVersion } from "./challenges";
import { refundEnrolment, runLedger } from "./settlement";
import type { PaidCheckout } from "./payments";
import { appeals, auditLog, challenges, checkins, enrolments, interests, ledger, nudges, perks, reviews, tasks, users, type Challenge, type Enrolment, type User } from "./schema";

/** Someone who got in no longer needs to hear about the next one. */
const stopWaiting = (tx: Db, e: Enrolment) => tx.delete(interests).where(and(eq(interests.challengeId, e.challengeId), eq(interests.userId, e.userId)));

export async function join(
  ctx: Ctx,
  user: User,
  input: { challengeId: string; acceptedRules: boolean; adult: boolean; invite?: string; /** The version of the words they read. */ version?: string },
): Promise<{ enrolment: Enrolment; checkoutUrl: string | null }> {
  const [challenge] = await ctx.db.select().from(challenges).where(eq(challenges.id, input.challengeId));
  need(challenge && joinable(ctx, challenge), "This challenge isn't taking new people.");
  need(challenge.creatorId !== user.id, "You're running this one, so you can't join it.");
  need(user.name, "Add your name first.");
  need(input.acceptedRules, "Read the rules and tick the box to join.");
  const needsAdult = challenge.priceCents > 0 || challenge.cashBackCents > 0;
  need(!needsAdult || input.adult, "You need to be 18 or over to join a paid challenge.");
  need(challenge.priceCents === 0 || ctx.payments, "Payments aren't open yet.");

  const now = ctx.now();
  let crew: string | undefined;
  if (input.invite) {
    const [friend] = await ctx.db.select({ crew: enrolments.crew }).from(enrolments).where(and(eq(enrolments.inviteCode, input.invite), eq(enrolments.challengeId, challenge.id)));
    crew = friend?.crew;
  }
  const inviteCode = randomBytes(5).toString("hex");
  const values = {
    status: challenge.priceCents === 0 ? ("active" as const) : ("pending_payment" as const),
    crew: crew ?? inviteCode,
    rulesAcceptedAt: now,
    adultConfirmedAt: input.adult ? now : null,
    joinedAt: challenge.priceCents === 0 ? now : null,
  };
  const enrolment = await ctx.db.transaction(async (tx) => {
    await stillHere(tx, user);
    // Held until this place exists, so the challenge can't be edited or cancelled in between. With a limit, people also go one at a time.
    const [current] = await tx.select().from(challenges).where(eq(challenges.id, challenge.id)).for(challenge.places === null ? "share" : "no key update");
    need(current && joinable(ctx, current), "This challenge isn't taking new people.");
    need(wordsVersion(current) === (input.version ?? wordsVersion(challenge)), "The creator just changed the wording. Reload the page and read it again before you join.");
    need((await placesLeft(ctx, tx, current, user.id)) !== 0, "This challenge is full.");
    const [place] = await tx
      .insert(enrolments)
      .values({ ...values, challengeId: challenge.id, userId: user.id, inviteCode, createdAt: now })
      // Someone who left the checkout page can start again, and the new checkout gets its own full time. Anyone already in can't.
      .onConflictDoUpdate({ target: [enrolments.challengeId, enrolments.userId], set: { ...values, createdAt: now }, setWhere: eq(enrolments.status, "pending_payment") })
      .returning();
    need(place, "You've already joined or left this challenge.");
    if (place.status === "active") await stopWaiting(tx, place);
    return place;
  });
  if (challenge.priceCents === 0) return { enrolment, checkoutUrl: null };

  const checkout = await ctx.payments!.checkout({
    enrolmentId: enrolment.id,
    title: `${challenge.title} (${challenge.lengthDays} days)`,
    amountCents: challenge.priceCents,
    email: user.email,
    returnUrl: `${ctx.env.appUrl}/paid?session={CHECKOUT_SESSION_ID}`,
    cancelUrl: `${ctx.env.appUrl}/c/${challenge.slug}`,
  });
  await ctx.db.update(enrolments).set({ checkoutId: checkout.id }).where(eq(enrolments.id, enrolment.id));
  return { enrolment, checkoutUrl: checkout.url };
}

/** Called by both the webhook and the return page. Whichever comes second changes nothing. */
export async function confirmPayment(ctx: Ctx, paid: PaidCheckout): Promise<Enrolment | null> {
  const now = ctx.now();
  const result = await ctx.db.transaction(async (tx) => {
    // With a limit, wait for anyone joining at this moment. The challenge comes before the place, as it does when one is cancelled.
    const [about] = await tx.select({ id: challenges.id, places: challenges.places }).from(enrolments).innerJoin(challenges, eq(challenges.id, enrolments.challengeId)).where(eq(enrolments.id, paid.enrolmentId));
    if (about && about.places !== null) await tx.select({ id: challenges.id }).from(challenges).where(eq(challenges.id, about.id)).for("no key update");
    const [row] = await tx.select({ enrolment: enrolments, challenge: challenges }).from(enrolments).innerJoin(challenges, eq(challenges.id, enrolments.challengeId)).where(eq(enrolments.id, paid.enrolmentId)).for("update", { of: enrolments });
    if (!row) return null;
    const { enrolment, challenge } = row;
    // Two checkout tabs can both be paid. The second payment is refunded under its own key.
    const [first] = await tx.select().from(ledger).where(eq(ledger.key, `sale:${enrolment.id}`));
    if (first) return { enrolment, duplicate: first.reference !== paid.chargeId };
    need(paid.amountCents === challenge.priceCents, "The amount paid doesn't match the price.");
    await tx.insert(ledger).values({ key: `sale:${enrolment.id}`, enrolmentId: enrolment.id, kind: "sale", amountCents: paid.amountCents, status: "done", reference: paid.chargeId, doneAt: now });

    let auditReason: string | null = null;
    if (paid.cardFingerprint) {
      const [same] = await tx.select({ id: enrolments.id }).from(enrolments).where(and(eq(enrolments.challengeId, challenge.id), eq(enrolments.cardFingerprint, paid.cardFingerprint), ne(enrolments.id, enrolment.id))).limit(1);
      if (same) auditReason = "The same card paid for another place in this challenge";
    }
    const [updated] = await tx
      .update(enrolments)
      .set({ paymentIntentId: paid.paymentIntentId, chargeId: paid.chargeId, cardFingerprint: paid.cardFingerprint, auditReason, joinedAt: now, ...(enrolment.status === "pending_payment" ? { status: "active" as const } : {}) })
      .where(eq(enrolments.id, enrolment.id))
      .returning();
    if (enrolment.status === "refunded") {
      // The challenge was called off while they were paying.
      await tx.insert(ledger).values({ key: `refund:${enrolment.id}`, enrolmentId: enrolment.id, kind: "refund", amountCents: paid.amountCents, status: "pending" }).onConflictDoNothing();
    } else if (!joinable(ctx, challenge) || (await placesLeft(ctx, tx, challenge, enrolment.userId)) === 0) {
      // Joining closed, or the last place went to someone else after this checkout ran out of time.
      await refundEnrolment(tx, updated!, now);
    } else {
      await stopWaiting(tx, updated!);
    }
    return { enrolment: updated!, duplicate: false };
  });
  if (!result) return null;
  if (result.duplicate) {
    await ctx.payments?.refund({ key: `duplicate:${paid.paymentIntentId}`, paymentIntentId: paid.paymentIntentId, amountCents: paid.amountCents });
  }
  await runLedger(ctx);
  return result.enrolment;
}

/** The bank has already taken the money back, so record it and stop any further payout. */
export async function chargeDisputed(ctx: Ctx, chargeId: string): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    const [closed] = await tx.update(enrolments).set({ status: "refunded", settledAt: ctx.now() }).where(and(eq(enrolments.chargeId, chargeId), eq(enrolments.status, "active"), sql`${enrolments.outcome} is null`)).returning();
    await tx.insert(auditLog).values({ action: closed ? "charge.disputed" : "charge.disputed_after_settlement", subjectId: closed?.id ?? chargeId });
    if (!closed) return;
    const [sale] = await tx.select().from(ledger).where(eq(ledger.key, `sale:${closed.id}`));
    if (sale) await tx.insert(ledger).values({ key: `refund:${closed.id}`, enrolmentId: closed.id, kind: "refund", amountCents: sale.amountCents, status: "done", reference: "card dispute", doneAt: ctx.now() }).onConflictDoNothing();
  });
}

export async function mine(ctx: Ctx, user: User, id: string) {
  const [row] = await ctx.db.select({ enrolment: enrolments, challenge: challenges }).from(enrolments).innerJoin(challenges, eq(challenges.id, enrolments.challengeId)).where(and(eq(enrolments.id, id), eq(enrolments.userId, user.id)));
  return row ?? null;
}

/** Before day 1 anyone can leave with a full refund, no reason needed. */
export async function leave(ctx: Ctx, user: User, id: string): Promise<void> {
  const row = await mine(ctx, user, id);
  need(row && row.enrolment.status === "active", "You're not in this challenge.");
  need(dayNumber(row.challenge.startDate, row.challenge.timeZone, ctx.now()) < 1, "The challenge has started. Ask for a refund instead and a person will look at it.");
  await ctx.db.transaction((tx) => refundEnrolment(tx, row.enrolment, ctx.now()));
  await runLedger(ctx);
}

export interface Standing extends Progress {
  enrolmentId: string;
  userId: string;
  name: string;
  crew: string;
  /** Set once the result is final. */
  outcome: Enrolment["outcome"];
}

const PACKED = ["approved", "pending", "rejected"] as const;

/** Everyone's standing in one challenge, best first. */
export async function standings(ctx: Ctx, challenge: Challenge): Promise<Standing[]> {
  const [people, proof, taskRows, reviewed] = await Promise.all([
    ctx.db.select({ id: enrolments.id, userId: enrolments.userId, crew: enrolments.crew, auditResult: enrolments.auditResult, outcome: enrolments.outcome, name: users.name }).from(enrolments).innerJoin(users, eq(users.id, enrolments.userId)).where(and(eq(enrolments.challengeId, challenge.id), eq(enrolments.status, "active"))),
    // One row a person, with each check in packed into a number. A big challenge has a hundred thousand, and every page view needs them.
    ctx.db
      .select({ enrolmentId: checkins.enrolmentId, packed: sql<number[]>`array_agg(${checkins.day} * 100 + ${tasks.position} * 10 + case ${checkins.status} when 'approved' then 0 when 'pending' then 1 else 2 end)` })
      .from(checkins)
      .innerJoin(enrolments, eq(enrolments.id, checkins.enrolmentId))
      .innerJoin(tasks, eq(tasks.id, checkins.taskId))
      .where(and(eq(enrolments.challengeId, challenge.id), eq(enrolments.status, "active")))
      .groupBy(checkins.enrolmentId),
    ctx.db.select({ id: tasks.id }).from(tasks).where(eq(tasks.challengeId, challenge.id)),
    ctx.db.select({ userId: reviews.reviewerId, n: sql<number>`count(*)::int` }).from(reviews).innerJoin(checkins, eq(checkins.id, reviews.checkinId)).innerJoin(enrolments, eq(enrolments.id, checkins.enrolmentId)).where(and(eq(enrolments.challengeId, challenge.id), isNotNull(reviews.verdict))).groupBy(reviews.reviewerId),
  ]);
  const byPerson = new Map(proof.map((p) => [p.enrolmentId, p.packed.map((n) => ({ day: Math.floor(n / 100), taskId: String(Math.floor(n / 10) % 10), status: PACKED[n % 10]! }))]));
  const reviewCounts = new Map(reviewed.map((r) => [r.userId, r.n]));
  const today = dayNumber(challenge.startDate, challenge.timeZone, ctx.now());
  return people
    .map((person) => {
      const p = progress({ lengthDays: challenge.lengthDays, taskCount: taskRows.length, checkins: byPerson.get(person.id) ?? [], today });
      return {
        ...p,
        finished: p.finished && person.auditResult !== "failed",
        points: p.points + (reviewCounts.get(person.userId) ?? 0) * POINTS.review,
        enrolmentId: person.id,
        userId: person.userId,
        name: person.name,
        crew: person.crew,
        outcome: person.outcome,
      };
    })
    .sort((a, b) => b.points - a.points || b.streak - a.streak || a.name.localeCompare(b.name) || a.enrolmentId.localeCompare(b.enrolmentId));
}

export async function myChallenges(ctx: Ctx, user: User) {
  const rows = await ctx.db.select({ enrolment: enrolments, challenge: challenges }).from(enrolments).innerJoin(challenges, eq(challenges.id, enrolments.challengeId)).where(and(eq(enrolments.userId, user.id), inArray(enrolments.status, ["active", "refunded"]))).orderBy(desc(challenges.startDate));
  return Promise.all(
    rows.map(async (row) => {
      const [proof, taskRows] = await Promise.all([
        ctx.db.select({ day: checkins.day, taskId: checkins.taskId, status: checkins.status }).from(checkins).where(eq(checkins.enrolmentId, row.enrolment.id)),
        ctx.db.select({ id: tasks.id }).from(tasks).where(eq(tasks.challengeId, row.challenge.id)),
      ]);
      const today = dayNumber(row.challenge.startDate, row.challenge.timeZone, ctx.now());
      return { ...row, today, progress: progress({ lengthDays: row.challenge.lengthDays, taskCount: taskRows.length, checkins: proof, today }) };
    }),
  );
}

/** Everything the participant's own page shows. */
export async function participantView(ctx: Ctx, user: User, id: string) {
  const row = await mine(ctx, user, id);
  if (!row || row.enrolment.status === "pending_payment") return null;
  const { enrolment, challenge } = row;
  const [table, taskRows, proof, nudgeRows, perkRows, appealRows, money] = await Promise.all([
    standings(ctx, challenge),
    ctx.db.select().from(tasks).where(eq(tasks.challengeId, challenge.id)).orderBy(asc(tasks.position)),
    ctx.db
      .select({ id: checkins.id, day: checkins.day, taskId: checkins.taskId, status: checkins.status, route: checkins.route, reason: checkins.reason, note: checkins.note, attempts: checkins.attempts, decidedAt: checkins.decidedAt, hasPhoto: sql<boolean>`${checkins.photo} is not null` })
      .from(checkins)
      .where(eq(checkins.enrolmentId, id))
      .orderBy(desc(checkins.day)),
    ctx.db.select().from(nudges).where(eq(nudges.challengeId, challenge.id)).orderBy(desc(nudges.createdAt)).limit(5),
    ctx.db.select().from(perks).where(eq(perks.challengeId, challenge.id)).orderBy(asc(perks.points)),
    ctx.db.select().from(appeals).where(eq(appeals.enrolmentId, id)).orderBy(desc(appeals.createdAt)),
    ctx.db.select().from(ledger).where(eq(ledger.enrolmentId, id)),
  ]);
  const me = table.find((s) => s.enrolmentId === id);
  const points = me?.points ?? 0;
  return {
    enrolment,
    challenge,
    /** They paid, but were refunded in the same moment because there was no place for them. */
    tooLate: enrolment.status === "refunded" && enrolment.joinedAt !== null && enrolment.joinedAt.getTime() === enrolment.settledAt?.getTime(),
    tasks: taskRows,
    checkins: proof,
    nudges: nudgeRows,
    appeals: appealRows,
    money,
    me,
    today: dayNumber(challenge.startDate, challenge.timeZone, ctx.now()),
    rank: table.findIndex((s) => s.enrolmentId === id) + 1,
    people: table.length,
    top: table.slice(0, 10),
    crew: table.filter((s) => s.crew === enrolment.crew && s.enrolmentId !== id),
    perks: perkRows.map((p) => ({ id: p.id, title: p.title, points: p.points, detail: points >= p.points ? p.detail : null })),
    // Only sent once the result is final.
    rewardDetail: enrolment.outcome === "finished" ? challenge.rewardDetail : null,
  };
}

export async function setShared(ctx: Ctx, user: User, id: string, shared: boolean): Promise<void> {
  const row = await mine(ctx, user, id);
  need(row?.enrolment.outcome === "finished", "You can share this once your finish is confirmed.");
  await ctx.db.update(enrolments).set({ shared }).where(eq(enrolments.id, id));
}

/** Public result card. Exists only for people who chose to share. */
export async function shareCard(ctx: Ctx, id: string) {
  const [row] = await ctx.db
    .select({ name: users.name, title: challenges.title, lengthDays: challenges.lengthDays, slug: challenges.slug })
    .from(enrolments)
    .innerJoin(users, eq(users.id, enrolments.userId))
    .innerJoin(challenges, eq(challenges.id, enrolments.challengeId))
    .where(and(eq(enrolments.id, id), eq(enrolments.shared, true), eq(enrolments.outcome, "finished")));
  return row ?? null;
}
