import { randomBytes } from "node:crypto";
import { and, asc, count, desc, eq, gt, gte, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { maxCashBack, pricingProblem } from "@/lib/money";
import { paged } from "@/lib/paging";
import { RULES } from "@/lib/rules";
import { screen } from "@/lib/screening";
import { addDays, dayNumber, isDate, isTimeZone, localDate } from "@/lib/time";
import { stillHere } from "./auth";
import type { Ctx } from "./context";
import type { Db } from "./db";
import { queueRunsAgain } from "./emails";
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
  places: z.number().int().min(1).max(RULES.maxPlaces).nullable().default(null),
  reward: z.string().trim().max(200),
  rewardDetail: z.string().trim().max(500),
  tasks: z.array(z.object({ title: line(80), proof: z.enum(["photo", "note"]), guide: line(200) })).min(1).max(RULES.maxTasks),
  perks: z.array(z.object({ title: line(80), points: z.number().int().min(10).max(5000), detail: line(500) })).max(RULES.maxPerks),
});
export type ChallengeInput = z.infer<typeof challengeInput>;

export const wordsInput = challengeInput.pick({ title: true, summary: true, reward: true, rewardDetail: true }).extend({
  tasks: z.array(challengeInput.shape.tasks.element.omit({ proof: true }).extend({ id: z.string() })),
  perks: z.array(challengeInput.shape.perks.element.omit({ points: true }).extend({ id: z.string() })),
});
export type WordsInput = z.infer<typeof wordsInput>;

const FIELD_NAMES: Record<string, string> = {
  title: "title", summary: "summary", lengthDays: "length", startDate: "start date", timeZone: "time zone",
  priceCents: "price", cashBackCents: "cash back", places: "places", reward: "reward", rewardDetail: "reward details", tasks: "daily tasks", perks: "points perks",
};

function read<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const field = String(parsed.error.issues[0]?.path[0] ?? "");
  throw new UserError(`Check the ${FIELD_NAMES[field] ?? "form"}. Something is missing, too long or out of range.`);
}

/** The rules every published word has to pass, first time or edited. */
function checkWords(words: Omit<WordsInput, "tasks" | "perks"> & { tasks: { title: string; guide: string }[]; perks: { title: string; detail: string }[] }, price: { priceCents: number; cashBackCents: number }): void {
  need(price.priceCents === 0 || price.cashBackCents > 0 || words.reward, "Add a finisher reward. It's the reason people pay to follow through.");
  const issues = screen(words.title, words.summary, words.reward, words.rewardDetail, ...words.tasks.flatMap((t) => [t.title, t.guide]), ...words.perks.flatMap((p) => [p.title, p.detail]));
  if (issues.length) throw new UserError(issues.map((i) => `${i.message} (“${i.match}”)`).join(" "));
}

/**
 * Publishes a challenge. Only its words can change afterwards, and only until someone joins.
 * `from` is the finished challenge it's a copy of, whose interest list gets an email.
 */
export async function createChallenge(ctx: Ctx, creator: User, raw: unknown, from?: string): Promise<Challenge> {
  const input = read(challengeInput, raw);
  need(creator.name, "Add your name first, so people know who is running this.");
  const today = localDate(ctx.now(), input.timeZone);
  need(input.startDate > today, "Pick a start date from tomorrow onwards.");
  need(input.startDate <= addDays(today, 90), "Pick a start date in the next 90 days.");
  const feeBps = ctx.env.feeBps;
  const problem = pricingProblem({ priceCents: input.priceCents, feeBps, cashBackCents: input.cashBackCents });
  if (problem) throw new UserError(problem);
  checkWords(input, input);
  if (input.priceCents > 0) {
    need(ctx.payments, "Paid challenges aren't open yet. You can run this one for free with points.");
    need(creator.payoutsReady, "Set up payouts first, so your share has somewhere to go.");
  }

  const base = input.title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "challenge";
  const { tasks: taskInput, perks: perkInput, ...fields } = input;
  return ctx.db.transaction(async (tx) => {
    await stillHere(tx, creator);
    const [before] = from ? await tx.select().from(challenges).where(and(eq(challenges.id, from), eq(challenges.creatorId, creator.id))).for("update") : [];
    if (from) need(before && isOver(ctx, before), "You can copy a challenge once it's over.");
    const [challenge] = await tx.insert(challenges).values({ ...fields, creatorId: creator.id, feeBps, slug: `${base}-${randomBytes(3).toString("hex")}` }).returning();
    await tx.insert(tasks).values(taskInput.map((t, position) => ({ ...t, position, challengeId: challenge!.id })));
    if (perkInput.length) await tx.insert(perks).values(perkInput.map((p) => ({ ...p, challengeId: challenge!.id })));
    if (before) await queueRunsAgain(ctx, tx, before, challenge!);
    return challenge!;
  });
}

const LOCKED = "Someone has joined or started to, so the words are locked.";

/** Anyone at all, even someone who left or is still paying, agreed to the words as they were. */
const untouched = async (db: Db, challengeId: string) => !(await db.select({ id: enrolments.id }).from(enrolments).where(eq(enrolments.challengeId, challengeId)).limit(1)).length;

export const canEditWords = async (ctx: Ctx, challenge: Challenge) => joinable(ctx, challenge) && untouched(ctx.db, challenge.id);

/** The creator's own copy, with the parts only finishers see. */
export async function challengeWords(ctx: Ctx, user: User, id: string) {
  const challenge = await ownedChallenge(ctx, user, id);
  const [taskRows, perkRows] = await Promise.all([
    ctx.db.select().from(tasks).where(eq(tasks.challengeId, id)).orderBy(asc(tasks.position)),
    ctx.db.select().from(perks).where(eq(perks.challengeId, id)).orderBy(asc(perks.points)),
  ]);
  return { challenge, tasks: taskRows, perks: perkRows };
}

/** Whether its days are done or it was called off, so running it again makes sense. */
export const isOver = (ctx: Ctx, c: Challenge) => c.status !== "open" || dayNumber(c.startDate, c.timeZone, ctx.now()) > c.lengthDays;

/** A finished challenge as the start of a new one. Dates, people, results and posts stay behind. */
export async function challengeToCopy(ctx: Ctx, user: User, id: string) {
  const { challenge: c, tasks: taskRows, perks: perkRows } = await challengeWords(ctx, user, id);
  need(isOver(ctx, c), "You can copy a challenge once it's over.");
  return {
    key: c.id,
    title: c.title,
    summary: c.summary,
    lengthDays: c.lengthDays,
    timeZone: c.timeZone,
    priceCents: c.priceCents,
    cashBackCents: c.cashBackCents,
    places: c.places,
    reward: c.reward,
    rewardDetail: c.rewardDetail,
    tasks: taskRows.map((t) => ({ title: t.title, proof: t.proof, guide: t.guide })),
    perks: perkRows.map((p) => ({ title: p.title, points: p.points, detail: p.detail })),
  };
}

/** Changes the words and nothing else: the price, cash back, places, dates, kind of proof and points stay as published. */
export async function editWords(ctx: Ctx, user: User, id: string, raw: unknown): Promise<void> {
  const words = read(wordsInput, raw);
  await ctx.db.transaction(async (tx) => {
    // Joining takes a share of this lock, so nobody can join between the check and the change.
    const [challenge] = await tx.select().from(challenges).where(and(eq(challenges.id, id), eq(challenges.creatorId, user.id))).for("update");
    need(challenge, "You can only manage your own challenges.");
    need(joinable(ctx, challenge), "This challenge isn't taking new people, so its words are locked.");
    need(await untouched(tx, id), LOCKED);
    checkWords(words, challenge);
    const { tasks: taskWords, perks: perkWords, ...fields } = words;
    // Every row, once each, so nothing is left unchecked or belongs to another challenge.
    const same = (rows: { id: string }[], given: { id: string }[]) => rows.length === given.length && rows.every((r) => given.some((g) => g.id === r.id));
    const [taskRows, perkRows] = [await tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.challengeId, id)), await tx.select({ id: perks.id }).from(perks).where(eq(perks.challengeId, id))];
    need(same(taskRows, taskWords) && same(perkRows, perkWords), "This page is out of date. Reload it and try again.");
    for (const { id: taskId, title, guide } of taskWords) await tx.update(tasks).set({ title, guide }).where(eq(tasks.id, taskId));
    for (const { id: perkId, title, detail } of perkWords) await tx.update(perks).set({ title, detail }).where(eq(perks.id, perkId));
    await tx.update(challenges).set({ ...fields, editedAt: ctx.now() }).where(eq(challenges.id, id));
  });
}

/** Which version of the words someone is looking at. */
export const wordsVersion = (c: Pick<Challenge, "editedAt">) => c.editedAt?.toISOString() ?? "";

export const cashBackLimit = (ctx: Ctx, priceCents: number) => maxCashBack(priceCents, ctx.env.feeBps);

export async function challengeBySlug(ctx: Ctx, slug: string) {
  const [row] = await ctx.db.select({ challenge: challenges, creator: users.name, creatorGone: sql<boolean>`${users.deletedAt} is not null` }).from(challenges).innerJoin(users, eq(users.id, challenges.creatorId)).where(eq(challenges.slug, slug));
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
export const joinable = (ctx: Ctx, c: Pick<Challenge, "status" | "startDate" | "timeZone">) => c.status === "open" && dayNumber(c.startDate, c.timeZone, ctx.now()) <= 1;

/** Everyone in, and anyone who might be paying right now. */
const taking = (now: Date) => or(eq(enrolments.status, "active"), and(eq(enrolments.status, "pending_payment"), gt(enrolments.createdAt, new Date(now.getTime() - RULES.holdMinutes * 60_000))));

/** How many more people fit, or null if there's no limit. A person's own place or open checkout never counts against them. */
export async function placesLeft(ctx: Ctx, db: Db, c: Pick<Challenge, "id" | "places">, forUser = ""): Promise<number | null> {
  if (c.places === null) return null;
  const [taken] = await db.select({ n: count() }).from(enrolments).where(and(eq(enrolments.challengeId, c.id), ne(enrolments.userId, forUser), taking(ctx.now())));
  return Math.max(0, c.places - taken!.n);
}

/** Challenges people can still join, soonest first, a page at a time. */
export async function openChallenges(ctx: Ctx, asked?: unknown) {
  // Whether joining is still open depends on each one's time zone, so that comes before cutting a page.
  const all = await ctx.db
    .select({ id: challenges.id, status: challenges.status, startDate: challenges.startDate, timeZone: challenges.timeZone })
    .from(challenges)
    .where(and(eq(challenges.status, "open"), gte(challenges.startDate, addDays(localDate(ctx.now(), "UTC"), -1))))
    .orderBy(asc(challenges.startDate), asc(challenges.id));
  const open = all.filter((c) => joinable(ctx, c));
  const page = paged(asked, open.length, 12);
  const people = (which: SQL | undefined) => sql<number>`(select count(*)::int from ${enrolments} where ${enrolments.challengeId} = ${challenges.id} and ${which})`;
  const rows = await ctx.db
    .select({ challenge: challenges, creator: users.name, joined: people(eq(enrolments.status, "active")), taken: people(taking(ctx.now())) })
    .from(challenges)
    .innerJoin(users, eq(users.id, challenges.creatorId))
    .where(inArray(challenges.id, open.slice(page.skip, page.skip + page.size).map((c) => c.id)))
    .orderBy(asc(challenges.startDate), asc(challenges.id));
  return { page, rows: rows.map(({ taken, ...r }) => ({ ...r, left: r.challenge.places === null ? null : Math.max(0, r.challenge.places - taken) })) };
}

/** Challenges search engines should know about: anything open or running. */
export async function listedChallenges(ctx: Ctx, limit = 5000) {
  return ctx.db.select({ slug: challenges.slug, editedAt: challenges.editedAt, createdAt: challenges.createdAt }).from(challenges).where(eq(challenges.status, "open")).orderBy(desc(challenges.startDate)).limit(limit);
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
