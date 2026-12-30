import { and, count, eq, isNotNull, isNull, ne, notInArray, sql } from "drizzle-orm";
import { codeWord } from "@/lib/codeword";
import { paged } from "@/lib/paging";
import { RULES } from "@/lib/rules";
import { addDays, dayNumber, endsAt, HOUR, startOfDay } from "@/lib/time";
import type { Ctx } from "./context";
import { ownedChallenge } from "./challenges";
import type { Db } from "./db";
import { queueRejected } from "./emails";
import { mine } from "./enrolments";
import { need } from "./errors";
import { hashDistance, preparePhoto, SAME_PHOTO_BITS } from "./photos";
import { isAdmin } from "./auth";
import { appeals, auditLog, challenges, checkins, enrolments, reviews, tasks, users, type Checkin, type Enrolment, type User } from "./schema";

export const MAX_ATTEMPTS_PER_DAY = 3;

export const todaysCode = (ctx: Ctx, enrolmentId: string, day: number) => codeWord(ctx.env.secret, enrolmentId, day);

const normalise = (note: string) => note.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Takes today's proof, checks it, and either approves it or sends it to people. */
export async function submitProof(
  ctx: Ctx,
  user: User,
  input: { enrolmentId: string; taskId: string; day: number; photo?: Buffer; note?: string },
): Promise<Checkin> {
  const row = await mine(ctx, user, input.enrolmentId);
  need(row && row.enrolment.status === "active" && row.challenge.status === "open", "You're not in this challenge.");
  const { enrolment, challenge } = row;
  const day = dayNumber(challenge.startDate, challenge.timeZone, ctx.now());
  need(day >= 1, "The challenge hasn't started yet.");
  need(day <= challenge.lengthDays, "The challenge is over.");
  need(input.day === day, "It's a new day now, so there are new code words. Refresh and try again.");
  const [task] = await ctx.db.select().from(tasks).where(and(eq(tasks.id, input.taskId), eq(tasks.challengeId, challenge.id)));
  need(task, "That task isn't part of this challenge.");
  const [previous] = await ctx.db.select({ status: checkins.status, attempts: checkins.attempts }).from(checkins).where(and(eq(checkins.enrolmentId, enrolment.id), eq(checkins.taskId, task.id), eq(checkins.day, day)));
  need(!previous || previous.status === "rejected", "You've already sent today's proof for this.");
  need(!previous || previous.attempts < MAX_ATTEMPTS_PER_DAY, "That's three tries today. You can appeal the last decision.");

  const code = todaysCode(ctx, enrolment.id, day);
  const flags: string[] = [];
  let photo: Buffer | null = null;
  let photoHash: string | null = null;
  let note: string | null = null;
  // Earlier proof from this challenge, plus this person's proof anywhere.
  const comparable = and(sql`(${enrolments.challengeId} = ${challenge.id} or ${enrolments.userId} = ${user.id})`, sql`not (${checkins.enrolmentId} = ${enrolment.id} and ${checkins.taskId} = ${task.id} and ${checkins.day} = ${day})`);
  if (task.proof === "photo") {
    need(input.photo?.length, "Take a photo first.");
    const prepared = await preparePhoto(input.photo);
    photo = prepared.jpeg;
    photoHash = prepared.hash;
    const seen = await ctx.db.select({ hash: checkins.photoHash }).from(checkins).innerJoin(enrolments, eq(enrolments.id, checkins.enrolmentId)).where(and(isNotNull(checkins.photoHash), comparable));
    if (seen.some((s) => hashDistance(s.hash!, prepared.hash) <= SAME_PHOTO_BITS)) flags.push("Looks like a photo that was already used");
  } else {
    note = input.note?.trim() ?? "";
    need(note.length >= RULES.minNoteLength, `Write a little more. ${RULES.minNoteLength} characters is enough.`);
    need(note.length <= 2000, "Keep it under 2,000 characters.");
    const text = normalise(note);
    const seen = await ctx.db.select({ note: checkins.note }).from(checkins).innerJoin(enrolments, eq(enrolments.id, checkins.enrolmentId)).where(and(isNotNull(checkins.note), comparable));
    if (seen.some((s) => normalise(s.note!) === text)) flags.push("Same words as an earlier note");
  }

  const verdict = flags.length || !ctx.judge ? null : await ctx.judge({ task: task.title, guide: task.guide, codeWord: code, photo: photo ?? undefined, note: note ?? undefined });
  const approved = verdict?.approve === true;
  const reviewers = approved || flags.length ? [] : await pickReviewers(ctx, enrolment);
  const values = {
    codeWord: code,
    photo,
    photoHash,
    note,
    flags,
    status: approved ? ("approved" as const) : ("pending" as const),
    route: approved ? ("ai" as const) : reviewers.length ? ("peers" as const) : ("creator" as const),
    aiConfidence: verdict?.confidence ?? null,
    reason: approved ? verdict.reason : "",
    decidedAt: approved ? ctx.now() : null,
    createdAt: ctx.now(),
  };
  return ctx.db.transaction(async (tx) => {
    const [saved] = await tx
      .insert(checkins)
      .values({ ...values, enrolmentId: enrolment.id, taskId: task.id, day })
      .onConflictDoUpdate({ target: [checkins.enrolmentId, checkins.taskId, checkins.day], set: { ...values, attempts: sql`${checkins.attempts} + 1` }, setWhere: eq(checkins.status, "rejected") })
      .returning();
    need(saved, "You've already sent today's proof for this.");
    await tx.delete(reviews).where(eq(reviews.checkinId, saved.id));
    if (reviewers.length) await tx.insert(reviews).values(reviewers.map((reviewerId) => ({ checkinId: saved.id, reviewerId })));
    return saved;
  });
}

/** Three people from the same challenge who didn't join together with this person. Fewer than three goes to the creator. */
async function pickReviewers(ctx: Ctx, enrolment: Enrolment): Promise<string[]> {
  // People whose verdicts keep being overturned stop being asked.
  const unreliable = ctx.db.select({ id: reviews.reviewerId }).from(reviews).where(isNotNull(reviews.agreed)).groupBy(reviews.reviewerId).having(sql`count(*) >= 5 and avg(case when ${reviews.agreed} then 1.0 else 0.0 end) < 0.6`);
  const waiting = sql`(select count(*) from ${reviews} where ${reviews.reviewerId} = ${enrolments.userId} and ${reviews.verdict} is null)`;
  const people = await ctx.db
    .select({ id: enrolments.userId })
    .from(enrolments)
    .where(and(eq(enrolments.challengeId, enrolment.challengeId), eq(enrolments.status, "active"), ne(enrolments.userId, enrolment.userId), ne(enrolments.crew, enrolment.crew), notInArray(enrolments.userId, unreliable)))
    .orderBy(waiting, sql`random()`)
    .limit(RULES.peerReviewers);
  return people.length === RULES.peerReviewers ? people.map((p) => p.id) : [];
}

/** Proof waiting for this person's eyes. Names are left out on purpose. */
export async function reviewQueue(ctx: Ctx, user: User) {
  return ctx.db
    .select({ id: checkins.id, day: checkins.day, codeWord: checkins.codeWord, note: checkins.note, hasPhoto: sql<boolean>`${checkins.photo} is not null`, task: tasks.title, guide: tasks.guide, challenge: challenges.title })
    .from(reviews)
    .innerJoin(checkins, eq(checkins.id, reviews.checkinId))
    .innerJoin(tasks, eq(tasks.id, checkins.taskId))
    .innerJoin(challenges, eq(challenges.id, tasks.challengeId))
    .where(and(eq(reviews.reviewerId, user.id), isNull(reviews.verdict), eq(checkins.status, "pending"), eq(checkins.route, "peers")))
    .orderBy(checkins.createdAt)
    .limit(20);
}

const decided = { id: checkins.id, enrolmentId: checkins.enrolmentId, taskId: checkins.taskId, day: checkins.day, attempts: checkins.attempts, reason: checkins.reason };

/** Tells someone their proof was rejected, and only offers what they can still do about it. */
async function tellRejected(ctx: Ctx, tx: Db, proof: Pick<Checkin, keyof typeof decided>): Promise<void> {
  const [row] = await tx
    .select({ enrolment: enrolments, challenge: challenges, task: tasks.title, appealId: appeals.id })
    .from(enrolments)
    .innerJoin(challenges, eq(challenges.id, enrolments.challengeId))
    .innerJoin(tasks, eq(tasks.id, proof.taskId))
    .leftJoin(appeals, eq(appeals.checkinId, proof.id))
    .where(eq(enrolments.id, proof.enrolmentId));
  // Someone who left, or was refunded, has nothing riding on this.
  if (!row || row.enrolment.status !== "active" || row.enrolment.outcome) return;
  const { challenge } = row;
  const canRetry = proof.attempts < MAX_ATTEMPTS_PER_DAY && dayNumber(challenge.startDate, challenge.timeZone, ctx.now()) === proof.day;
  await queueRejected(ctx, tx, row, {
    ...proof,
    task: row.task,
    // The last minute of the day, like the reminders.
    retryBy: canRetry ? new Date(startOfDay(addDays(challenge.startDate, proof.day), challenge.timeZone).getTime() - 60_000) : null,
    appealBy: row.appealId ? null : appealDeadline(ctx.now()),
  });
}

export async function peerVerdict(ctx: Ctx, user: User, checkinId: string, verdict: "approve" | "reject"): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    // Lock the proof so two last votes can't both miss the majority.
    const [proof] = await tx.select({ id: checkins.id, status: checkins.status, route: checkins.route }).from(checkins).where(eq(checkins.id, checkinId)).for("update");
    need(proof?.status === "pending" && proof.route === "peers", "This one has already been decided.");
    const [cast] = await tx.update(reviews).set({ verdict }).where(and(eq(reviews.checkinId, checkinId), eq(reviews.reviewerId, user.id), isNull(reviews.verdict))).returning();
    need(cast, "This one isn't yours to review.");
    const votes = await tx.select({ verdict: reviews.verdict }).from(reviews).where(eq(reviews.checkinId, checkinId));
    const same = votes.filter((v) => v.verdict === verdict).length;
    if (same <= RULES.peerReviewers / 2) return;
    const status = verdict === "approve" ? ("approved" as const) : ("rejected" as const);
    const [result] = await tx.update(checkins).set({ status, decidedAt: ctx.now(), reason: verdict === "approve" ? "Confirmed by other participants." : "Two participants couldn't match this to the task and code words." }).where(eq(checkins.id, checkinId)).returning(decided);
    if (status === "rejected") await tellRejected(ctx, tx, result!);
    await tx.update(reviews).set({ agreed: sql`${reviews.verdict} = ${verdict}` }).where(and(eq(reviews.checkinId, checkinId), isNotNull(reviews.verdict)));
  });
}

/** A creator can decide any proof that's still waiting in their own challenge. */
export async function creatorVerdict(ctx: Ctx, user: User, checkinId: string, verdict: "approve" | "reject", reason: string): Promise<void> {
  const [row] = await ctx.db.select({ challengeId: enrolments.challengeId }).from(checkins).innerJoin(enrolments, eq(enrolments.id, checkins.enrolmentId)).where(eq(checkins.id, checkinId));
  need(row, "That proof is gone.");
  await ownedChallenge(ctx, user, row.challengeId);
  need(verdict === "approve" || reason.trim().length >= 5, "Say why, so they can fix it or appeal.");
  await ctx.db.transaction(async (tx) => {
    const [result] = await tx
      .update(checkins)
      .set({ status: verdict === "approve" ? "approved" : "rejected", route: "creator", reason: reason.trim().slice(0, 300) || "Confirmed by the creator.", decidedAt: ctx.now() })
      .where(and(eq(checkins.id, checkinId), eq(checkins.status, "pending")))
      .returning(decided);
    need(result, "This one has already been decided.");
    if (verdict === "reject") await tellRejected(ctx, tx, result);
    await tx.insert(auditLog).values({ actorId: user.id, action: `proof.${verdict}`, subjectId: checkinId, detail: { reason: reason.trim() } });
  });
}

const QUEUE_PAGE = 50;

export async function creatorQueue(ctx: Ctx, challengeId: string, asked?: unknown) {
  const waiting = and(eq(enrolments.challengeId, challengeId), eq(enrolments.status, "active"), eq(checkins.status, "pending"));
  const [all] = await ctx.db.select({ n: count() }).from(checkins).innerJoin(enrolments, eq(enrolments.id, checkins.enrolmentId)).where(waiting);
  const page = paged(asked, all!.n, QUEUE_PAGE);
  const rows = await ctx.db
    .select({ id: checkins.id, day: checkins.day, codeWord: checkins.codeWord, note: checkins.note, flags: checkins.flags, route: checkins.route, hasPhoto: sql<boolean>`${checkins.photo} is not null`, task: tasks.title, name: users.name })
    .from(checkins)
    .innerJoin(tasks, eq(tasks.id, checkins.taskId))
    .innerJoin(enrolments, eq(enrolments.id, checkins.enrolmentId))
    .innerJoin(users, eq(users.id, enrolments.userId))
    .where(waiting)
    // The id settles ties, so nothing shows on two pages or none.
    .orderBy(sql`cardinality(${checkins.flags}) desc`, sql`case ${checkins.route} when 'creator' then 0 else 1 end`, checkins.createdAt, checkins.id)
    .limit(page.size)
    .offset(page.skip);
  return { rows, page };
}

/** Photos are private: the person, the creator, assigned reviewers and admins only. */
export async function photoFor(ctx: Ctx, user: User, checkinId: string): Promise<Buffer | null> {
  const [row] = await ctx.db
    .select({ photo: checkins.photo, owner: enrolments.userId, creator: challenges.creatorId, reviewer: sql<boolean>`exists (select 1 from ${reviews} where ${reviews.checkinId} = ${checkins.id} and ${reviews.reviewerId} = ${user.id} and ${reviews.verdict} is null)` })
    .from(checkins)
    .innerJoin(enrolments, eq(enrolments.id, checkins.enrolmentId))
    .innerJoin(challenges, eq(challenges.id, enrolments.challengeId))
    .where(eq(checkins.id, checkinId));
  if (!row?.photo) return null;
  return row.owner === user.id || row.creator === user.id || row.reviewer || isAdmin(ctx, user) ? row.photo : null;
}

export const appealDeadline = (decidedAt: Date) => new Date(decidedAt.getTime() + RULES.appealWindowHours * HOUR);
export const reviewsClose = (c: Parameters<typeof endsAt>[0]) => new Date(endsAt(c).getTime() + RULES.reviewWindowHours * HOUR);
