import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { strToU8, Zip, ZipDeflate, ZipPassThrough } from "fflate";
import type { Ctx } from "./context";
import { photoFor } from "./checkins";
import { appeals, auditLog, challenges, checkins, emails, enrolments, interests, ledger, loginCodes, nudges, perks, reviews, sessions, tasks, type User } from "./schema";

/** Said in the file itself, so nobody takes it for everything when it isn't. */
export const LEFT_OUT = [
  "Other people's names, proof and decisions.",
  "Rewards and perks you haven't unlocked.",
  "Signals we use to catch cheating, such as why something was picked for a check by hand. Ask us about these.",
  "Sign in secrets, and the scrambled copy of your internet address we keep for about a day.",
];

const photoPath = (slug: string, day: number, task: number) => `photos/${slug}/day-${String(day).padStart(2, "0")}-task-${task}.jpg`;

/** Everything we hold about one person. Fields are named one by one, so a new column stays private until someone adds it here. */
export async function exportData(ctx: Ctx, user: User) {
  const joined = await ctx.db.select({ enrolment: enrolments, challenge: challenges }).from(enrolments).innerJoin(challenges, eq(challenges.id, enrolments.challengeId)).where(eq(enrolments.userId, user.id)).orderBy(asc(enrolments.createdAt));
  const created = await ctx.db.select().from(challenges).where(eq(challenges.creatorId, user.id)).orderBy(asc(challenges.createdAt));
  const joinedIds = joined.map((j) => j.enrolment.id);
  const createdIds = created.map((c) => c.id);
  const [proof, appealRows, money, payouts, taskRows, perkRows, posts, reviewed, decisions, sent, codes, signedIn, askedAbout] = await Promise.all([
    ctx.db
      .select({ id: checkins.id, enrolmentId: checkins.enrolmentId, day: checkins.day, task: tasks.title, position: tasks.position, codeWord: checkins.codeWord, note: checkins.note, photoHash: checkins.photoHash, hasPhoto: sql<boolean>`${checkins.photo} is not null`, status: checkins.status, route: checkins.route, reason: checkins.reason, attempts: checkins.attempts, createdAt: checkins.createdAt, decidedAt: checkins.decidedAt })
      .from(checkins)
      .innerJoin(tasks, eq(tasks.id, checkins.taskId))
      .where(inArray(checkins.enrolmentId, joinedIds))
      .orderBy(asc(checkins.day), asc(tasks.position)),
    ctx.db.select().from(appeals).where(inArray(appeals.enrolmentId, joinedIds)).orderBy(asc(appeals.createdAt)),
    ctx.db.select().from(ledger).where(inArray(ledger.enrolmentId, joinedIds)).orderBy(asc(ledger.createdAt)),
    ctx.db.select({ challengeId: enrolments.challengeId, amountCents: ledger.amountCents, status: ledger.status, reference: ledger.reference, doneAt: ledger.doneAt }).from(ledger).innerJoin(enrolments, eq(enrolments.id, ledger.enrolmentId)).where(and(inArray(enrolments.challengeId, createdIds), eq(ledger.kind, "creator_payout"))).orderBy(asc(ledger.createdAt)),
    ctx.db.select().from(tasks).where(inArray(tasks.challengeId, createdIds)).orderBy(asc(tasks.position)),
    ctx.db.select().from(perks).where(inArray(perks.challengeId, createdIds)).orderBy(asc(perks.points)),
    ctx.db.select().from(nudges).where(inArray(nudges.challengeId, createdIds)).orderBy(asc(nudges.createdAt)),
    ctx.db.select({ challenge: challenges.title, day: checkins.day, verdict: reviews.verdict, matchedFinalDecision: reviews.agreed, askedAt: reviews.createdAt }).from(reviews).innerJoin(checkins, eq(checkins.id, reviews.checkinId)).innerJoin(enrolments, eq(enrolments.id, checkins.enrolmentId)).innerJoin(challenges, eq(challenges.id, enrolments.challengeId)).where(eq(reviews.reviewerId, user.id)).orderBy(asc(reviews.createdAt)),
    ctx.db.select({ action: auditLog.action, detail: auditLog.detail, at: auditLog.createdAt }).from(auditLog).where(eq(auditLog.actorId, user.id)).orderBy(asc(auditLog.createdAt)),
    ctx.db.select({ subject: emails.subject, text: emails.text, createdAt: emails.createdAt, sentAt: emails.sentAt }).from(emails).where(eq(emails.userId, user.id)).orderBy(asc(emails.createdAt)),
    ctx.db.select({ askedAt: loginCodes.createdAt, usedAt: loginCodes.usedAt }).from(loginCodes).where(eq(loginCodes.email, user.email)).orderBy(asc(loginCodes.createdAt)),
    ctx.db.select({ expiresAt: sessions.expiresAt }).from(sessions).where(eq(sessions.userId, user.id)).orderBy(asc(sessions.expiresAt)),
    ctx.db.select({ challenge: challenges.title, askedAt: interests.createdAt }).from(interests).innerJoin(challenges, eq(challenges.id, interests.challengeId)).where(eq(interests.userId, user.id)).orderBy(asc(interests.createdAt)),
  ]);

  const photos: { id: string; path: string; at: Date }[] = [];
  const challengesJoined = joined.map(({ enrolment: e, challenge: c }) => ({
    title: c.title,
    startDate: c.startDate,
    lengthDays: c.lengthDays,
    timeZone: c.timeZone,
    priceCents: c.priceCents,
    promisedCashBackCents: c.cashBackCents,
    promisedReward: c.reward,
    status: e.status,
    inviteCode: e.inviteCode,
    startedJoiningAt: e.createdAt,
    joinedAt: e.joinedAt,
    rulesAcceptedAt: e.rulesAcceptedAt,
    adultConfirmedAt: e.adultConfirmedAt,
    outcome: e.outcome,
    outcomeAt: e.settledAt,
    rewardDetail: e.outcome === "finished" ? c.rewardDetail : null,
    publicFinisherCard: e.shared,
    checkedByHand: e.auditResult ? { result: e.auditResult, note: e.auditNote } : null,
    payment: { stripeCheckout: e.checkoutId, stripePayment: e.paymentIntentId, stripeCharge: e.chargeId, cardFingerprint: e.cardFingerprint },
    // The creator's share isn't this person's money, so it's not shown here.
    money: money.filter((m) => m.enrolmentId === e.id && m.kind !== "creator_payout").map((m) => ({ kind: m.kind, amountCents: m.amountCents, status: m.status, reference: m.reference, createdAt: m.createdAt, doneAt: m.doneAt })),
    proof: proof
      .filter((p) => p.enrolmentId === e.id)
      .map((p) => {
        const path = p.hasPhoto ? photoPath(c.slug, p.day, p.position + 1) : null;
        if (path) photos.push({ id: p.id, path, at: p.createdAt });
        return { day: p.day, task: p.task, codeWords: p.codeWord, note: p.note, photo: path, photoFingerprint: p.photoHash, status: p.status, decidedBy: p.status === "pending" ? null : p.route, reason: p.reason, tries: p.attempts, sentAt: p.createdAt, decidedAt: p.decidedAt };
      }),
    appeals: appealRows.filter((a) => a.enrolmentId === e.id).map((a) => ({ kind: a.kind, day: proof.find((p) => p.id === a.checkinId)?.day ?? null, reason: a.reason, status: a.status, decision: a.decision, createdAt: a.createdAt, decidedAt: a.decidedAt })),
  }));

  const data = {
    exportedAt: ctx.now(),
    currency: "AUD",
    leftOut: LEFT_OUT,
    account: { email: user.email, name: user.name, timeZone: user.timeZone, dailyReminders: user.reminders, lastRemindedOn: user.remindedOn, stripeAccount: user.stripeAccountId, payoutsReady: user.payoutsReady, createdAt: user.createdAt },
    challengesJoined,
    challengesCreated: created.map((c) => ({
      title: c.title,
      summary: c.summary,
      slug: c.slug,
      startDate: c.startDate,
      lengthDays: c.lengthDays,
      timeZone: c.timeZone,
      priceCents: c.priceCents,
      platformFeeBps: c.feeBps,
      cashBackCents: c.cashBackCents,
      places: c.places,
      reward: c.reward,
      rewardDetail: c.rewardDetail,
      status: c.status,
      createdAt: c.createdAt,
      tasks: taskRows.filter((t) => t.challengeId === c.id).map((t) => ({ title: t.title, proof: t.proof, guide: t.guide })),
      perks: perkRows.filter((p) => p.challengeId === c.id).map((p) => ({ title: p.title, points: p.points, detail: p.detail })),
      posts: posts.filter((n) => n.challengeId === c.id).map((n) => ({ day: n.day, body: n.body, videoUrl: n.videoUrl, createdAt: n.createdAt })),
      payouts: payouts.filter((p) => p.challengeId === c.id).map((p) => ({ amountCents: p.amountCents, status: p.status, reference: p.reference, doneAt: p.doneAt })),
    })),
    waitingToHearAbout: askedAbout,
    reviewsOfOtherPeople: reviewed,
    decisionsYouMade: decisions,
    emails: sent,
    signInCodes: codes,
    signedInUntil: signedIn.map((s) => s.expiresAt),
  };
  return { data, photos };
}

/** A zip with data.json and every photo we still have. Photos are read one at a time as the download asks for them, so a month of them never sits in memory. */
export async function exportZip(ctx: Ctx, user: User): Promise<ReadableStream<Uint8Array>> {
  const { data, photos } = await exportData(ctx, user);
  let out!: ReadableStreamDefaultController<Uint8Array>;
  const zip = new Zip((error, chunk, last) => {
    if (error) return out.error(error);
    out.enqueue(chunk);
    if (last) out.close();
  });
  let next = 0;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      out = controller;
      const file = new ZipDeflate("data.json", { level: 6 });
      file.mtime = ctx.now();
      zip.add(file);
      file.push(strToU8(JSON.stringify(data, null, 2)), true);
    },
    async pull() {
      while (next < photos.length) {
        const { id, path, at } = photos[next++]!;
        const photo = await photoFor(ctx, user, id);
        if (!photo) continue;
        const file = new ZipPassThrough(path);
        file.mtime = at;
        zip.add(file);
        file.push(new Uint8Array(photo), true);
        return;
      }
      zip.end();
    },
    cancel: () => zip.terminate(),
  });
}
