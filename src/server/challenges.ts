import { randomBytes } from "node:crypto";
import { and, asc, count, eq, gte, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { maxCashBack, pricingProblem } from "@/lib/money";
import { RULES } from "@/lib/rules";
import { screen } from "@/lib/screening";
import { addDays, dayNumber, isDate, isTimeZone, localDate } from "@/lib/time";
import { stillHere } from "./auth";
import type { Ctx } from "./context";
import { need, UserError } from "./errors";
import { auditLog, challenges, enrolments, nudges, perks, tasks, users, type Challenge, type User } from "./schema";
import { refundEnrolment, runLedger } from "./settlement";

const line = (max: number) => z.string().trim().min(1).max(max);
export const challengeInput = z.object({
  title: line(80),
  summary: line(400),
  lengthDays: z.number().refine((n) => (RULES.lengths as readonly number[]).includes(n)),
  startDate: z.string().refine(isDate),
  timeZone: z.string().refine(isTimeZone),
  priceCents: z.number().int().min(0),
  cashBackCents: z.number().int().min(0),
  reward: z.string().trim().max(200),
  rewardDetail: z.string().trim().max(500),
  tasks: z.array(z.object({ title: line(80), proof: z.enum(["photo", "note"]), guide: line(200) })).min(1).max(RULES.maxTasks),
  perks: z.array(z.object({ title: line(80), points: z.number().int().min(10).max(5000), detail: line(500) })).max(3),
});
export type ChallengeInput = z.infer<typeof challengeInput>;

const FIELD_NAMES: Record<string, string> = {
  title: "title", summary: "summary", lengthDays: "length", startDate: "start date", timeZone: "time zone",
  priceCents: "price", cashBackCents: "cash back", reward: "reward", rewardDetail: "reward details", tasks: "daily tasks", perks: "points perks",
};

/** Publishes a challenge. Nothing about it can change afterwards, so the reward is fixed before day 1. */
export async function createChallenge(ctx: Ctx, creator: User, raw: unknown): Promise<Challenge> {
  const parsed = challengeInput.safeParse(raw);
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? "");
    throw new UserError(`Check the ${FIELD_NAMES[field] ?? "form"}. Something is missing or too long.`);
  }
  const input = parsed.data;
  need(creator.name, "Add your name first, so people know who is running this.");
  const today = localDate(ctx.now(), input.timeZone);
  need(input.startDate > today, "Pick a start date from tomorrow onwards.");
  need(input.startDate <= addDays(today, 90), "Pick a start date in the next 90 days.");
  const feeBps = ctx.env.feeBps;
  const problem = pricingProblem({ priceCents: input.priceCents, feeBps, cashBackCents: input.cashBackCents });
  if (problem) throw new UserError(problem);
  need(input.priceCents === 0 || input.cashBackCents > 0 || input.reward, "Add a finisher reward. It's the reason people pay to follow through.");
  const issues = screen(input.title, input.summary, input.reward, input.rewardDetail, ...input.tasks.flatMap((t) => [t.title, t.guide]), ...input.perks.flatMap((p) => [p.title, p.detail]));
  if (issues.length) throw new UserError(issues.map((i) => `${i.message} (“${i.match}”)`).join(" "));
  if (input.priceCents > 0) {
    need(ctx.payments, "Paid challenges aren't open yet. You can run this one for free with points.");
    need(creator.payoutsReady, "Set up payouts first, so your share has somewhere to go.");
  }

  const base = input.title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "challenge";
  const { tasks: taskInput, perks: perkInput, ...fields } = input;
  return ctx.db.transaction(async (tx) => {
    await stillHere(tx, creator);
    const [challenge] = await tx.insert(challenges).values({ ...fields, creatorId: creator.id, feeBps, slug: `${base}-${randomBytes(3).toString("hex")}` }).returning();
    await tx.insert(tasks).values(taskInput.map((t, position) => ({ ...t, position, challengeId: challenge!.id })));
    if (perkInput.length) await tx.insert(perks).values(perkInput.map((p) => ({ ...p, challengeId: challenge!.id })));
    return challenge!;
  });
}

export const cashBackLimit = (ctx: Ctx, priceCents: number) => maxCashBack(priceCents, ctx.env.feeBps);

export async function challengeBySlug(ctx: Ctx, slug: string) {
  const [row] = await ctx.db.select({ challenge: challenges, creator: users.name }).from(challenges).innerJoin(users, eq(users.id, challenges.creatorId)).where(eq(challenges.slug, slug));
  if (!row) return null;
  const [taskRows, perkRows, [joined]] = await Promise.all([
    ctx.db.select().from(tasks).where(eq(tasks.challengeId, row.challenge.id)).orderBy(asc(tasks.position)),
    // The detail is the perk itself, so it never leaves the server here.
    ctx.db.select({ id: perks.id, title: perks.title, points: perks.points }).from(perks).where(eq(perks.challengeId, row.challenge.id)).orderBy(asc(perks.points)),
    ctx.db.select({ n: count() }).from(enrolments).where(and(eq(enrolments.challengeId, row.challenge.id), eq(enrolments.status, "active"))),
  ]);
  return { ...row, tasks: taskRows, perks: perkRows, joined: joined!.n };
}

/** Joining stays open until the end of day 1. */
export const joinable = (ctx: Ctx, c: Challenge) => c.status === "open" && dayNumber(c.startDate, c.timeZone, ctx.now()) <= 1;

export async function openChallenges(ctx: Ctx, limit = 12) {
  const rows = await ctx.db
    .select({ challenge: challenges, creator: users.name, joined: sql<number>`(select count(*)::int from ${enrolments} where ${enrolments.challengeId} = ${challenges.id} and ${enrolments.status} = 'active')` })
    .from(challenges)
    .innerJoin(users, eq(users.id, challenges.creatorId))
    .where(and(eq(challenges.status, "open"), gte(challenges.startDate, addDays(localDate(ctx.now(), "UTC"), -1))))
    .orderBy(asc(challenges.startDate))
    .limit(limit);
  return rows.filter((r) => joinable(ctx, r.challenge));
}

export async function ownedChallenge(ctx: Ctx, user: User, id: string): Promise<Challenge> {
  const [challenge] = await ctx.db.select().from(challenges).where(and(eq(challenges.id, id), eq(challenges.creatorId, user.id)));
  need(challenge, "You can only manage your own challenges.");
  return challenge;
}

export async function postNudge(ctx: Ctx, user: User, challengeId: string, body: string, videoUrl: string): Promise<void> {
  const challenge = await ownedChallenge(ctx, user, challengeId);
  need(challenge.status === "open", "This challenge is over.");
  const text = body.trim();
  need(text.length > 0 && text.length <= 500, "Write a message of up to 500 characters.");
  const issues = screen(text);
  need(!issues.length, issues[0]?.message ?? "");
  const url = videoUrl.trim();
  if (url) need(URL.canParse(url) && new URL(url).protocol === "https:", "Use a video link that starts with https.");
  await ctx.db.insert(nudges).values({ challengeId, day: dayNumber(challenge.startDate, challenge.timeZone, ctx.now()), body: text, videoUrl: url || null, createdAt: ctx.now() });
}

/** Calls the whole thing off. Everyone who paid gets everything back. */
export async function cancelChallenge(ctx: Ctx, user: User, challengeId: string): Promise<void> {
  const challenge = await ownedChallenge(ctx, user, challengeId);
  const day = dayNumber(challenge.startDate, challenge.timeZone, ctx.now());
  need(day <= challenge.lengthDays, "This challenge has finished, so it can't be cancelled.");
  await ctx.db.transaction(async (tx) => {
    const [cancelled] = await tx.update(challenges).set({ status: "cancelled" }).where(and(eq(challenges.id, challengeId), eq(challenges.status, "open"))).returning();
    need(cancelled, "This challenge is already closed.");
    const people = await tx.select().from(enrolments).where(and(eq(enrolments.challengeId, challengeId), inArray(enrolments.status, ["active", "pending_payment"])));
    for (const person of people) await refundEnrolment(tx, person, ctx.now());
    await tx.insert(auditLog).values({ actorId: user.id, action: "challenge.cancelled", subjectId: challengeId, detail: { day, people: people.length } });
  });
  await runLedger(ctx);
}
