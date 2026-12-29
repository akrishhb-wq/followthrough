import { and, desc, eq, sql } from "drizzle-orm";
import { split } from "@/lib/money";
import { dayNumber } from "@/lib/time";
import { creatorQueue } from "./checkins";
import { canEditWords, ownedChallenge } from "./challenges";
import type { Ctx } from "./context";
import { standings } from "./enrolments";
import { interestCount } from "./interest";
import { auditLog, challenges, checkins, enrolments, ledger, nudges, type User } from "./schema";

export async function creatorChallenges(ctx: Ctx, user: User) {
  const mine = and(eq(challenges.creatorId, user.id), eq(enrolments.status, "active"));
  const n = sql<number>`count(*)::int`;
  const [rows, joined, waiting] = await Promise.all([
    ctx.db.select().from(challenges).where(eq(challenges.creatorId, user.id)).orderBy(desc(challenges.startDate)),
    ctx.db.select({ id: enrolments.challengeId, n }).from(enrolments).innerJoin(challenges, eq(challenges.id, enrolments.challengeId)).where(mine).groupBy(enrolments.challengeId),
    ctx.db.select({ id: enrolments.challengeId, n }).from(checkins).innerJoin(enrolments, eq(enrolments.id, checkins.enrolmentId)).innerJoin(challenges, eq(challenges.id, enrolments.challengeId)).where(and(mine, eq(checkins.status, "pending"))).groupBy(enrolments.challengeId),
  ]);
  const count = (list: { id: string; n: number }[], id: string) => list.find((x) => x.id === id)?.n ?? 0;
  return rows.map((challenge) => ({ challenge, joined: count(joined, challenge.id), waiting: count(waiting, challenge.id), today: dayNumber(challenge.startDate, challenge.timeZone, ctx.now()) }));
}

export async function dashboard(ctx: Ctx, user: User, challengeId: string) {
  const challenge = await ownedChallenge(ctx, user, challengeId);
  const [people, queue, posts, money, flagged, editable, interested] = await Promise.all([
    standings(ctx, challenge),
    creatorQueue(ctx, challengeId),
    ctx.db.select().from(nudges).where(eq(nudges.challengeId, challengeId)).orderBy(desc(nudges.createdAt)),
    ctx.db.select({ kind: ledger.kind, cents: sql<number>`coalesce(sum(${ledger.amountCents}), 0)::int` }).from(ledger).innerJoin(enrolments, eq(enrolments.id, ledger.enrolmentId)).where(eq(enrolments.challengeId, challengeId)).groupBy(ledger.kind),
    ctx.db.select({ n: sql<number>`count(*)::int` }).from(checkins).innerJoin(enrolments, eq(enrolments.id, checkins.enrolmentId)).where(and(eq(enrolments.challengeId, challengeId), sql`cardinality(${checkins.flags}) > 0`)),
    canEditWords(ctx, challenge),
    interestCount(ctx, challengeId),
  ]);
  const today = dayNumber(challenge.startDate, challenge.timeZone, ctx.now());
  const elapsed = Math.min(Math.max(today, 0), challenge.lengthDays);
  const daily = Array.from({ length: challenge.lengthDays }, (_, i) => ({
    day: i + 1,
    checkedIn: i < elapsed ? people.filter((p) => p.days[i] === "done" || p.days[i] === "waiting").length : null,
    droppedOff: i < elapsed ? people.filter((p) => p.days.indexOf("missed") === i).length : 0,
  }));
  const worst = daily.reduce((a, b) => (b.droppedOff > a.droppedOff ? b : a), daily[0]!);
  const total = (kind: string) => money.find((m) => m.kind === kind)?.cents ?? 0;
  const salesCents = total("sale") - total("refund");
  const paying = challenge.priceCents ? Math.round(salesCents / challenge.priceCents) : 0;
  const onTrack = people.filter((p) => p.onTrack).length;
  return {
    challenge,
    editable,
    interested,
    today,
    people,
    queue,
    nudges: posts,
    daily,
    dropOffDay: worst.droppedOff ? worst.day : null,
    flagged: flagged[0]!.n,
    onTrack,
    finished: people.filter((p) => p.finished).length,
    money: {
      salesCents,
      feeCents: paying * split(challenge, false).platformCents,
      /** If everyone still on track finishes. */
      rewardCents: (today > challenge.lengthDays ? people.filter((p) => p.finished).length : onTrack) * challenge.cashBackCents,
      paidOutCents: total("creator_payout"),
    },
  };
}

export async function decisionLog(ctx: Ctx, limit = 50) {
  return ctx.db.select().from(auditLog).orderBy(desc(auditLog.createdAt)).limit(limit);
}

