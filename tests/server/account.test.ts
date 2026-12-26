import { beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { deleteAccount, deletionBlocker } from "@/server/account";
import { appealProof } from "@/server/appeals";
import { userForToken } from "@/server/auth";
import { cancelChallenge, challengeBySlug, createChallenge, postNudge } from "@/server/challenges";
import { creatorVerdict, reviewQueue, submitProof } from "@/server/checkins";
import { dashboard } from "@/server/dashboard";
import { confirmPayment, join, setShared, shareCard, standings } from "@/server/enrolments";
import { appeals, auditLog, challenges, checkins, emails, enrolments, ledger, reviews, users, type Challenge, type User } from "@/server/schema";
import { runLedger, settleDue } from "@/server/settlement";
import { note, picture, world } from "./helpers";

let w: Awaited<ReturnType<typeof world>>;
beforeEach(async () => {
  w = await world();
});

const remove = (user: User) => deleteAccount(w.ctx, user, user.email);
const free = { priceCents: 0, cashBackCents: 0 };
const enrolmentsOf = (user: User) => w.ctx.db.select().from(enrolments).where(eq(enrolments.userId, user.id));
const accountOf = async (user: User) => (await w.ctx.db.select().from(users).where(eq(users.id, user.id)))[0]!;
async function finish(c: Challenge, user: User, enrolmentId: string) {
  const taskId = await w.taskOf(c);
  for (let day = 1; day <= 7; day++) {
    w.day(day);
    const proof = await submitProof(w.ctx, user, { enrolmentId, taskId, day, note: note(user.name) });
    await creatorVerdict(w.ctx, w.creator, proof.id, "approve", "");
  }
  w.day(12);
  await settleDue(w.ctx);
  // One in twenty is picked for a check by hand. Pass it, so the test doesn't depend on a random id.
  await w.ctx.db.update(enrolments).set({ auditResult: "passed" }).where(eq(enrolments.id, enrolmentId));
  await settleDue(w.ctx);
}
/** Every table as text, to look for anything left behind. The decision log is kept on purpose. */
async function everything() {
  const tables = ["users", "sessions", "challenges", "enrolments", "checkins", "reviews", "nudges", "appeals", "ledger", "emails"];
  const rows = await Promise.all(tables.map((t) => w.ctx.db.execute(sql.raw(`select * from ${t}`))));
  return JSON.stringify(rows);
}

describe("delete my account", () => {
  it("needs the right email", async () => {
    const ann = await w.person("Ann");
    await expect(deleteAccount(w.ctx, ann, "bob@example.com")).rejects.toThrow("isn't the email");
    await deleteAccount(w.ctx, ann, " ANN@example.com ");
    expect((await accountOf(ann)).deletedAt).toEqual(w.ctx.now());
  });

  it("removes every trace of someone in a free challenge", async () => {
    const c = await w.challenge({ ...free, tasks: [{ title: "Read", proof: "photo", guide: "Show the book" }] });
    const ann = await w.person("Ann", { timeZone: "Australia/Perth" });
    const a = await w.joinAs(ann, c);
    w.day(1);
    const proof = await submitProof(w.ctx, ann, { enrolmentId: a.id, taskId: await w.taskOf(c), day: 1, photo: await picture(1) });
    await creatorVerdict(w.ctx, w.creator, proof.id, "reject", "No book in sight");
    await appealProof(w.ctx, ann, proof.id, "The book is on the left");
    await remove(ann);
    const left = await everything();
    for (const trace of ["ann@", "Ann", "Perth", "No book", "on the left", a.id, proof.id]) expect(left).not.toContain(trace);
  });

  it("signs them out everywhere, and the same email starts fresh", async () => {
    const ann = await w.person("Ann");
    const [one, two] = [await w.signIn(ann.email), await w.signIn(ann.email)];
    await remove(ann);
    expect(await userForToken(w.ctx, one.token)).toBeNull();
    expect(await userForToken(w.ctx, two.token)).toBeNull();
    const again = await w.signIn(ann.email);
    expect(again.user).toMatchObject({ name: "", deletedAt: null });
    expect(again.user.id).not.toBe(ann.id);
    await expect(w.signIn((await accountOf(ann)).email)).rejects.toThrow("valid email");
  });

  it("refunds a paid place that hasn't started, once", async () => {
    const c = await w.challenge();
    const ann = await w.person("Ann");
    const a = await w.joinAs(ann, c);
    await remove(ann);
    await runLedger(w.ctx);
    await expect(remove(ann)).rejects.toThrow("already been deleted");
    expect(w.moves).toEqual([{ kind: "refund", key: `refund:${a.id}`, amountCents: 4000 }]);
    expect((await standings(w.ctx, c)).length).toBe(0);
  });

  it("still sends the refund when Stripe is down at the time", async () => {
    const ann = await w.person("Ann");
    await w.joinAs(ann, await w.challenge());
    w.breakPayments(true);
    await remove(ann);
    expect(w.moves).toEqual([]);
    w.breakPayments(false);
    await settleDue(w.ctx);
    expect(w.moves).toMatchObject([{ kind: "refund", amountCents: 4000 }]);
  });

  it("refunds a checkout that's paid after the account is gone, and clears one that never is", async () => {
    const c = await w.challenge();
    const input = { challengeId: c.id, acceptedRules: true, adult: true };
    const [ann, bob] = [await w.person("Ann"), await w.person("Bob")];
    const { enrolment, checkoutUrl } = await join(w.ctx, ann, input);
    await join(w.ctx, bob, input);
    await remove(ann);
    await remove(bob);
    await confirmPayment(w.ctx, (await w.ctx.payments!.paid(new URL(checkoutUrl!).searchParams.get("session")!))!);
    expect(w.moves).toEqual([{ kind: "refund", key: `refund:${enrolment.id}`, amountCents: 4000 }]);
    w.day(4);
    await settleDue(w.ctx);
    expect(await enrolmentsOf(ann)).toHaveLength(1);
    expect(await enrolmentsOf(bob)).toHaveLength(0);
  });

  it("waits for the result of a paid challenge that has started", async () => {
    const c = await w.challenge();
    const ann = await w.person("Ann");
    const a = await w.joinAs(ann, c);
    w.day(1);
    expect(await deletionBlocker(w.ctx, ann)).toMatch(/result isn't final\. Results are due after 11 Feb/);
    await expect(remove(ann)).rejects.toThrow("result isn't final");
    expect(await accountOf(ann)).toMatchObject({ name: "Ann", deletedAt: null });
    expect((await enrolmentsOf(ann))[0]).toMatchObject({ id: a.id, status: "active" });
  });

  it("keeps a finisher's payment records and the creator's figures, without the person", async () => {
    const c = await w.challenge();
    const ann = await w.person("Ann");
    const a = await w.joinAs(ann, c);
    await finish(c, ann, a.id);
    await setShared(w.ctx, ann, a.id, true);
    const money = await w.ctx.db.select().from(ledger).orderBy(ledger.key);
    const before = await dashboard(w.ctx, w.creator, c.id);
    await remove(ann);

    expect(money.map((m) => m.kind).sort()).toEqual(["cash_back", "creator_payout", "sale"]);
    expect(await w.ctx.db.select().from(ledger).orderBy(ledger.key)).toEqual(money);
    const after = await dashboard(w.ctx, w.creator, c.id);
    expect(after.money).toEqual(before.money);
    expect(after.finished).toBe(1);
    expect((await enrolmentsOf(ann))[0]).toMatchObject({ outcome: "finished", chargeId: `demo_ch_${a.id}`, cardFingerprint: null });
    expect(await shareCard(w.ctx, a.id)).toBeNull();
    expect(await w.ctx.db.select().from(emails)).toEqual([]);
    const left = await everything();
    for (const trace of ["ann@", "Ann", "lighthouse"]) expect(left).not.toContain(trace);
  });

  it("hands proof they were asked to check to the creator", async () => {
    const c = await w.challenge(free);
    const [ann, bob, cat, dan] = [await w.person("Ann"), await w.person("Bob"), await w.person("Cat"), await w.person("Dan")];
    const a = await w.joinAs(ann, c);
    for (const p of [bob, cat, dan]) await w.joinAs(p, c);
    w.day(1);
    const proof = await submitProof(w.ctx, ann, { enrolmentId: a.id, taskId: await w.taskOf(c), day: 1, note: note() });
    expect(proof.route).toBe("peers");
    await remove(bob);
    expect((await w.ctx.db.select().from(checkins))[0]).toMatchObject({ status: "pending", route: "creator" });
    expect(await reviewQueue(w.ctx, cat)).toEqual([]);
    expect(await w.ctx.db.select().from(reviews).where(eq(reviews.reviewerId, bob.id))).toEqual([]);
    await creatorVerdict(w.ctx, w.creator, proof.id, "approve", "");
  });

  it("leaves other people's data alone", async () => {
    const c = await w.challenge(free);
    const [ann, bob] = [await w.person("Ann"), await w.person("Bob")];
    const a = await w.joinAs(ann, c);
    const b = await w.joinAs(bob, c, a.inviteCode);
    w.day(1);
    const proof = await submitProof(w.ctx, bob, { enrolmentId: b.id, taskId: await w.taskOf(c), day: 1, note: note("bobs") });
    await creatorVerdict(w.ctx, w.creator, proof.id, "reject", "Not enough detail");
    await appealProof(w.ctx, bob, proof.id, "There was plenty of detail");
    const theirs = async () => [await accountOf(bob), await enrolmentsOf(bob), await w.ctx.db.select().from(checkins), await w.ctx.db.select().from(appeals), await w.ctx.db.select().from(emails)];
    const before = await theirs();
    await remove(ann);
    expect(await theirs()).toEqual(before);
  });
});

describe("a creator deleting their account", () => {
  it("has to finish or cancel what they're running", async () => {
    const c = await w.challenge();
    const ann = await w.person("Ann");
    await w.joinAs(ann, c);
    await expect(remove(w.creator)).rejects.toThrow("You're still running “Read 20 pages a day”");
    await cancelChallenge(w.ctx, w.creator, c.id);
    await remove(w.creator);
    expect(w.moves).toMatchObject([{ kind: "refund", amountCents: 4000 }]);
  });

  it("keeps the challenge and reward for people in it, and still gets paid", async () => {
    const c = await w.challenge();
    const ann = await w.person("Ann");
    const a = await w.joinAs(ann, c);
    await postNudge(w.ctx, w.creator, c.id, "Keep going", "");
    w.breakPayments(true);
    await finish(c, ann, a.id);
    await remove(w.creator);
    w.breakPayments(false);
    await runLedger(w.ctx);
    expect(w.moves.map((m) => m.kind).sort()).toEqual(["refund", "transfer"]);
    expect(await challengeBySlug(w.ctx, c.slug)).toMatchObject({ creator: "Deleted account", challenge: { rewardDetail: "https://example.com/call" } });
    expect(await everything()).not.toContain("Keep going");
  });

  it("takes challenges nobody joined with them, and the Stripe account if nothing was sold", async () => {
    const c = await w.challenge();
    await cancelChallenge(w.ctx, w.creator, c.id);
    await remove(w.creator);
    expect(await w.ctx.db.select().from(challenges)).toEqual([]);
    expect((await accountOf(w.creator)).stripeAccountId).toBeNull();
    expect(await w.ctx.db.select({ action: auditLog.action }).from(auditLog).where(eq(auditLog.subjectId, w.creator.id))).toEqual([{ action: "account.deleted" }]);
  });

  it("can't join or publish from a tab left open", async () => {
    const c = await w.challenge(free);
    const ann = await w.person("Ann", { payoutsReady: true });
    await remove(ann);
    await expect(w.joinAs(ann, c)).rejects.toThrow("has been deleted");
    await expect(createChallenge(w.ctx, ann, { title: "Walk", summary: "Walk daily.", lengthDays: 7, startDate: "2027-02-01", timeZone: "Australia/Sydney", ...free, reward: "", rewardDetail: "", tasks: [{ title: "Walk", proof: "note", guide: "Where?" }], perks: [] })).rejects.toThrow("has been deleted");
  });
});
