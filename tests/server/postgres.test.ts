import { describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { deleteAccount } from "@/server/account";
import { requestCode } from "@/server/auth";
import { creatorVerdict, photoFor, submitProof } from "@/server/checkins";
import { cancelChallenge, challengeToCopy, challengeWords, createChallenge, editWords, wordsVersion } from "@/server/challenges";
import { openDb } from "@/server/db";
import { sendEmails } from "@/server/emails";
import { confirmPayment, join } from "@/server/enrolments";
import { adminQueue, decideAudit } from "@/server/appeals";
import { askToHear } from "@/server/interest";
import { sendReminders } from "@/server/reminders";
import { emails, enrolments, interests, ledger } from "@/server/schema";
import { settleDue } from "@/server/settlement";
import { note, picture, world } from "./helpers";

const url = process.env.TEST_DATABASE_URL;

/** The other suites use the embedded database, which handles one query at a time. This one uses a real server. */
describe.skipIf(!url)("on a real Postgres server", () => {
  it("keeps sign in code limits when requests arrive together", async () => {
    const db = await openDb(url);
    await db.execute(sql`truncate users, login_codes, challenges, audit_log cascade`);
    const w = await world({ db });
    const ok = async (tries: Promise<unknown>[]) => (await Promise.allSettled(tries)).filter((t) => t.status === "fulfilled").length;
    expect(await ok(Array.from({ length: 12 }, (_, i) => requestCode(w.ctx, "a@example.com", `1.1.1.${i}`)))).toBe(5);
    expect(await ok(Array.from({ length: 40 }, (_, i) => requestCode(w.ctx, `p${i}@example.com`, "2.2.2.2")))).toBe(30);
    expect(w.mail).toHaveLength(35);
  });
  it("reminds each person once when two jobs run together", async () => {
    const db = await openDb(url);
    await db.execute(sql`truncate users, login_codes, challenges, audit_log cascade`);
    const w = await world({ db });
    const c = await w.challenge({ priceCents: 0, cashBackCents: 0 });
    for (const name of ["Ann", "Bob", "Cat"]) await w.joinAs(await w.person(name), c);
    w.at("2027-02-01T07:00:00Z");
    await Promise.all([sendReminders(w.ctx), sendReminders(w.ctx), sendReminders(w.ctx)]);
    expect(w.mail.map((m) => m.to).sort()).toEqual(["ann@example.com", "bob@example.com", "cat@example.com"]);
  });
  it("sends each result email once when jobs run together", async () => {
    const db = await openDb(url);
    await db.execute(sql`truncate users, login_codes, challenges, audit_log cascade`);
    const w = await world({ db });
    const c = await w.challenge({ priceCents: 0, cashBackCents: 0 });
    const taskId = await w.taskOf(c);
    for (const name of ["Ann", "Bob", "Cat"]) {
      w.day(0);
      const person = await w.person(name);
      const { id } = await w.joinAs(person, c);
      w.day(1);
      const proof = await submitProof(w.ctx, person, { enrolmentId: id, taskId, day: 1, note: note(name) });
      await creatorVerdict(w.ctx, w.creator, proof.id, "reject", "Not about a book");
    }
    await Promise.all([sendEmails(w.ctx), sendEmails(w.ctx), sendEmails(w.ctx)]);
    // A run that finds every row taken stops early, so finish off anything left.
    await sendEmails(w.ctx);
    expect(w.mail.map((m) => m.to).sort()).toEqual(["ann@example.com", "bob@example.com", "cat@example.com"]);
  });
  it("never lets someone join on words that change at the same moment", async () => {
    const db = await openDb(url);
    await db.execute(sql`truncate users, login_codes, challenges, audit_log cascade`);
    const w = await world({ db });
    for (let i = 0; i < 10; i++) {
      const c = await w.challenge();
      const person = await w.person(`P${i}`);
      const { tasks } = await challengeWords(w.ctx, w.creator, c.id);
      const edit = () => editWords(w.ctx, w.creator, c.id, { title: "New title", summary: "New words.", reward: "", rewardDetail: "", tasks, perks: [] });
      const enter = () => join(w.ctx, person, { challengeId: c.id, acceptedRules: true, adult: true, version: wordsVersion(c) });
      const results = await Promise.allSettled(i % 2 ? [edit(), enter()] : [enter(), edit()]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    }
  });
  it("never gives out more places than there are when people join and pay together", async () => {
    const db = await openDb(url);
    await db.execute(sql`truncate users, login_codes, challenges, audit_log cascade`);
    const w = await world({ db });
    const people = await Promise.all(Array.from({ length: 8 }, (_, i) => w.person(`P${i}`)));
    const free = await w.challenge({ priceCents: 0, cashBackCents: 0, places: 3 });
    const joined = await Promise.allSettled(people.map((p) => w.joinAs(p, free)));
    expect(joined.filter((j) => j.status === "fulfilled")).toHaveLength(3);

    // Two people pay late for the last place, while a third is joining.
    const paid = await w.challenge({ places: 1 });
    const checkouts = [];
    for (const [i, p] of people.slice(0, 2).entries()) {
      w.at(`2027-01-31T0${i}:00:00Z`);
      const { checkoutUrl } = await join(w.ctx, p, { challengeId: paid.id, acceptedRules: true, adult: true });
      checkouts.push((await w.ctx.payments!.paid(new URL(checkoutUrl!).searchParams.get("session")!))!);
    }
    w.at("2027-01-31T03:00:00Z");
    await Promise.allSettled([...checkouts.map((c) => confirmPayment(w.ctx, c)), w.joinAs(people[2]!, paid)]);
    const rows = await db.select().from(enrolments).where(eq(enrolments.challengeId, paid.id));
    expect(rows.filter((r) => r.status === "active")).toHaveLength(1);
    expect(w.moves.filter((m) => m.kind === "refund")).toHaveLength(rows.filter((r) => r.status === "refunded").length);
  });
  it("tells each person once when a challenge is published twice while someone deletes their account", async () => {
    const db = await openDb(url);
    await db.execute(sql`truncate users, login_codes, challenges, audit_log cascade`);
    const w = await world({ db });
    for (let i = 0; i < 5; i++) {
      const c = await w.challenge();
      await cancelChallenge(w.ctx, w.creator, c.id);
      const people = await Promise.all([1, 2, 3].map((n) => w.person(`P${i}${n}`)));
      await Promise.all(people.map((p) => askToHear(w.ctx, p, c.id)));
      const copy = await challengeToCopy(w.ctx, w.creator, c.id);
      const publish = () => createChallenge(w.ctx, w.creator, { ...copy, startDate: "2027-02-10" }, c.id);
      await Promise.all([publish(), deleteAccount(w.ctx, people[0]!, people[0]!.email), publish()]);
      expect(await db.select().from(interests)).toEqual([]);
      const told = (await db.select().from(emails)).map((e) => e.userId);
      expect(told).not.toContain(people[0]!.id);
      for (const p of people.slice(1)) expect(told.filter((t) => t === p.id)).toHaveLength(1);
    }
  });
  it("runs a challenge correctly when requests arrive together", async () => {
    const db = await openDb(url);
    await db.execute(sql`truncate users, login_codes, challenges, audit_log cascade`);
    const w = await world({ db });
    const c = await w.challenge({ tasks: [{ title: "Read", proof: "photo", guide: "Show the book" }] });
    const ann = await w.person("Ann");
    const { enrolment, checkoutUrl } = await join(w.ctx, ann, { challengeId: c.id, acceptedRules: true, adult: true });
    const paid = (await w.ctx.payments!.paid(new URL(checkoutUrl!).searchParams.get("session")!))!;
    await Promise.all(Array.from({ length: 5 }, () => confirmPayment(w.ctx, paid)));
    expect(await db.select().from(ledger)).toHaveLength(1);

    w.ctx.judge = async () => ({ approve: true, confidence: 0.95, reason: "Open book" });
    const taskId = await w.taskOf(c);
    for (let day = 1; day <= 7; day++) {
      w.day(day);
      const photo = await picture(day);
      const tries = await Promise.allSettled([1, 2, 3].map(() => submitProof(w.ctx, ann, { enrolmentId: enrolment.id, taskId, day, photo })));
      const saved = tries.filter((t) => t.status === "fulfilled");
      expect(saved).toHaveLength(1);
      expect((await photoFor(w.ctx, ann, saved[0]!.value.id))!.length).toBeGreaterThan(1000);
    }

    w.day(11);
    await settleDue(w.ctx);
    for (const audit of (await adminQueue(w.ctx, w.admin)).audits) await decideAudit(w.ctx, w.admin, audit.id, true, "");
    await Promise.all([settleDue(w.ctx), settleDue(w.ctx)]);
    expect((await db.select().from(enrolments).where(eq(enrolments.id, enrolment.id)))[0]!.outcome).toBe("finished");
    const rows = await db.select().from(ledger);
    expect(rows.map((r) => `${r.kind} ${r.amountCents} ${r.status}`).sort()).toEqual(["cash_back 2000 done", "creator_payout 1520 done", "sale 4000 done"]);
    // Each movement always uses the same key, so Stripe treats a repeat as the same request.
    expect(new Set(w.moves.map((m) => m.key)).size).toBe(2);
  });
});
