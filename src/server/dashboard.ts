import { and, count, desc, eq, gt, isNotNull, sql } from "drizzle-orm";
import { split } from "@/lib/money";
import { paged } from "@/lib/paging";
import { dayNumber } from "@/lib/time";
import { creatorQueue } from "./checkins";
import { canEditWords, ownedChallenge } from "./challenges";
import type { Ctx } from "./context";
import { standings } from "./enrolments";
import { interestCount } from "./interest";
import { standingWord } from "./people";
import { auditLog, challenges, checkins, enrolments, ledger, nudges, type User } from "./schema";

export async function creatorChallenges(ctx: Ctx, user: User) {
  const mine = and(eq(challenges.creatorId, user.id), eq(enrolments.status, "active"));
  const n = sql<number>`count(*)::int`;
  const [rows, joined, waiting, finished] = await Promise.all([
    ctx.db.select().from(challenges).where(eq(challenges.creatorId, user.id)).orderBy(desc(challenges.startDate)),
    ctx.db.select({ id: enrolments.challengeId, n }).from(enrolments).innerJoin(challenges, eq(challenges.id, enrolments.challengeId)).where(mine).groupBy(enrolments.challengeId),
    ctx.db.select({ id: enrolments.challengeId, n }).from(checkins).innerJoin(enrolments, eq(enrolments.id, checkins.enrolmentId)).innerJoin(challenges, eq(challenges.id, enrolments.challengeId)).where(and(mine, eq(checkins.status, "pending"))).groupBy(enrolments.challengeId),
    ctx.db.select({ id: enrolments.challengeId, n }).from(enrolments).innerJoin(challenges, eq(challenges.id, enrolments.challengeId)).where(and(mine, eq(enrolments.outcome, "finished"))).groupBy(enrolments.challengeId),
  ]);
  const count = (list: { id: string; n: number }[], id: string) => list.find((x) => x.id === id)?.n ?? 0;
  return rows.map((challenge) => ({ challenge, joined: count(joined, challenge.id), waiting: count(waiting, challenge.id), finished: count(finished, challenge.id), today: dayNumber(challenge.startDate, challenge.timeZone, ctx.now()) }));
}

export async function dashboard(ctx: Ctx, user: User, challengeId: string, queuePage?: unknown) {
  const challenge = await ownedChallenge(ctx, user, challengeId);
  const [people, queue, posts, money, flagged, editable, interested] = await Promise.all([
    standings(ctx, challenge),
    creatorQueue(ctx, challengeId, queuePage),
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
  // A final result wins over the days, as it does in the list of people.
  const finished = people.filter((p) => standingWord(p) === "Finished").length;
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
    /** The day the most people stopped being able to finish, and how many. */
    dropOff: worst.droppedOff ? { day: worst.day, people: worst.droppedOff } : null,
    flagged: flagged[0]!.n,
    onTrack,
    finished,
    money: {
      salesCents,
      feeCents: paying * split(challenge, false).platformCents,
      /** If everyone still on track finishes. */
      rewardCents: (today > challenge.lengthDays ? finished : onTrack) * challenge.cashBackCents,
      paidOutCents: total("creator_payout"),
    },
  };
}

/** Everyone who paid and has a final result, across the whole site. Refunded places don't count either way. */
export async function paidFinishRate(ctx: Ctx): Promise<{ finished: number; people: number }> {
  const [row] = await ctx.db
    .select({ finished: sql<number>`count(*) filter (where ${enrolments.outcome} = 'finished')::int`, people: sql<number>`count(*)::int` })
    .from(enrolments)
    .innerJoin(challenges, eq(challenges.id, enrolments.challengeId))
    .where(and(eq(enrolments.status, "active"), isNotNull(enrolments.outcome), gt(challenges.priceCents, 0)));
  return row!;
}

export async function decisionLog(ctx: Ctx, asked?: unknown) {
  const [all] = await ctx.db.select({ n: count() }).from(auditLog);
  const page = paged(asked, all!.n, 50);
  return { page, rows: await ctx.db.select().from(auditLog).orderBy(desc(auditLog.createdAt), desc(auditLog.id)).limit(page.size).offset(page.skip) };
}

