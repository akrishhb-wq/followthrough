import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { appealProof, decideAppeal, decideAudit, requestRefund } from "@/server/appeals";
import { cancelChallenge } from "@/server/challenges";
import { creatorVerdict, peerVerdict, submitProof } from "@/server/checkins";
import { MAX_TRIES, sendEmails } from "@/server/emails";
import { appeals, emails, enrolments, reviews, type Challenge, type Enrolment, type User } from "@/server/schema";
import { settleDue } from "@/server/settlement";
import { HOUR } from "@/lib/time";
import { note, world } from "./helpers";

let w: Awaited<ReturnType<typeof world>>;
beforeEach(async () => {
  w = await world();
});

const send = async (user: User, e: Enrolment, c: Challenge, day: number) => submitProof(w.ctx, user, { enrolmentId: e.id, taskId: await w.taskOf(c), day, note: note(user.name) });
const reject = (id: string) => creatorVerdict(w.ctx, w.creator, id, "reject", "No book\nin sight");
/** Ann, in a paid challenge, with day 1 rejected at noon. */
async function rejected(timeZone: string | null = null) {
  const c = await w.challenge();
  const ann = await w.person("Ann", { timeZone });
  const a = await w.joinAs(ann, c);
  w.day(1);
  const proof = await send(ann, a, c, 1);
  await reject(proof.id);
  return { c, ann, a, proof };
}
const latest = async () => {
  await sendEmails(w.ctx);
  return w.mail.at(-1)!;
};
const openAppeal = async () => (await w.ctx.db.select().from(appeals).where(eq(appeals.status, "open")))[0]!.id;
/** Settles twice, clearing anyone the random audit picked in between. */
const settle = async () => {
  await settleDue(w.ctx);
  for (const e of await w.ctx.db.select().from(enrolments)) if (e.auditReason && !e.auditResult && !e.outcome) await decideAudit(w.ctx, w.admin, e.id, true, "");
  await settleDue(w.ctx);
};

describe("rejected proof", () => {
  it("says why, and until when it can be sent again or appealed", async () => {
    const { a } = await rejected();
    expect(await sendEmails(w.ctx)).toEqual({ sent: 1, failed: 0 });
    const [mail] = w.mail;
    expect(mail).toMatchObject({ to: "ann@example.com", subject: "Day 1 wasn't accepted: Read 20 pages a day" });
    expect(mail!.text).toContain(`Your day 1 proof for "Read 20 pages" wasn't accepted.\nReason: No book in sight\n`);
    expect(mail!.text).toMatch(/Send it again by Mon.*1 Feb.*11:59\s?pm AEDT/);
    expect(mail!.text).toMatch(/Or appeal by Thu.*4 Feb.*12:00\s?pm AEDT/);
    expect(mail!.text).toContain(`http://localhost:3000/e/${a.id}`);
    expect(await sendEmails(w.ctx)).toEqual({ sent: 0, failed: 0 });
  });

  it("uses the person's own clock", async () => {
    await rejected("Europe/London");
    expect((await latest()).text).toMatch(/Send it again by.*12:59\s?pm GMT/);
  });

  it("only offers what's still possible", async () => {
    const { c, ann, a, proof } = await rejected();
    await appealProof(w.ctx, ann, proof.id, "It's on the table, on the left");
    for (let i = 0; i < 2; i++) await reject((await send(ann, a, c, 1)).id);
    // The third try, and this proof has already been appealed.
    let mail = await latest();
    expect(w.mail).toHaveLength(3);
    expect(mail.text).not.toMatch(/again|appeal/i);

    w.day(2);
    const late = await send(ann, a, c, 2);
    w.day(3);
    await reject(late.id);
    mail = await latest();
    expect(mail.text).not.toContain("Send it again");
    expect(mail.text).toContain("\nAppeal by ");
  });

  it("is also sent when participants decide, once", async () => {
    const c = await w.challenge({ priceCents: 0, cashBackCents: 0 });
    const ann = await w.person("Ann");
    const a = await w.joinAs(ann, c);
    const others = await Promise.all(["Bob", "Cat", "Dan"].map((n) => w.person(n)));
    for (const other of others) await w.joinAs(other, c);
    w.day(1);
    const proof = await send(ann, a, c, 1);
    expect(await w.ctx.db.select().from(reviews)).toHaveLength(3);
    await peerVerdict(w.ctx, others[0]!, proof.id, "reject");
    expect((await sendEmails(w.ctx)).sent).toBe(0);
    await peerVerdict(w.ctx, others[1]!, proof.id, "reject");
    expect((await latest()).to).toBe("ann@example.com");
    expect(w.mail).toHaveLength(1);
  });

  it("stays quiet about approvals, and for people who are out", async () => {
    const c = await w.challenge();
    const ann = await w.person("Ann");
    const a = await w.joinAs(ann, c);
    w.day(1);
    await creatorVerdict(w.ctx, w.creator, (await send(ann, a, c, 1)).id, "approve", "");
    w.day(2);
    const proof = await send(ann, a, c, 2);
    await cancelChallenge(w.ctx, w.creator, c.id);
    await reject(proof.id);
    expect((await sendEmails(w.ctx)).sent).toBe(0);
  });
});

describe("decided appeals", () => {
  it("gives the decision and the reason", async () => {
    const { ann, proof } = await rejected();
    await appealProof(w.ctx, ann, proof.id, "It's on the table, on the left");
    await decideAppeal(w.ctx, w.admin, await openAppeal(), true, "We can see it");
    const mail = await latest();
    expect(mail.subject).toBe("Appeal approved: Read 20 pages a day");
    expect(mail.text).toContain("Day 1 now counts.\nReason: We can see it");
  });

  it("says when a declined one is final", async () => {
    const { ann, proof } = await rejected();
    await appealProof(w.ctx, ann, proof.id, "It's on the table, on the left");
    await decideAppeal(w.ctx, w.admin, await openAppeal(), false, "No code words");
    expect((await latest()).text).toContain("Day 1 still doesn't count. This decision is final.\nReason: No code words");
  });

  it("covers refund requests", async () => {
    const { ann, a } = await rejected();
    await requestRefund(w.ctx, ann, a.id, "I broke my glasses");
    await decideAppeal(w.ctx, w.admin, await openAppeal(), false, "Try large print");
    expect(await latest()).toMatchObject({ subject: "Refund request declined: Read 20 pages a day" });
    await requestRefund(w.ctx, ann, a.id, "I really can't read");
    await decideAppeal(w.ctx, w.admin, await openAppeal(), true, "Fair enough");
    expect((await latest()).text).toContain("$40 is on its way back to your card.");
  });

  it("doesn't decline someone who already has their money back", async () => {
    const { c, ann, a } = await rejected();
    await sendEmails(w.ctx);
    await requestRefund(w.ctx, ann, a.id, "I broke my glasses");
    await cancelChallenge(w.ctx, w.creator, c.id);
    await decideAppeal(w.ctx, w.admin, await openAppeal(), false, "Already refunded");
    expect((await sendEmails(w.ctx)).sent).toBe(0);
  });
});

describe("final results", () => {
  it("tells finishers about their reward without giving the link away, and everyone else how far they got", async () => {
    const c = await w.challenge();
    const [ann, bob] = [await w.person("Ann"), await w.person("Bob", { reminders: false })];
    const [a, b] = [await w.joinAs(ann, c), await w.joinAs(bob, c)];
    for (let day = 1; day <= 7; day++) {
      w.day(day);
      await send(ann, a, c, day);
      if (day <= 2) await send(bob, b, c, day);
    }
    w.day(9);
    await settle();
    expect((await sendEmails(w.ctx)).sent).toBe(0);
    w.day(11);
    await settle();
    await settle();
    expect(await sendEmails(w.ctx)).toEqual({ sent: 2, failed: 0 });
    const to = (name: string) => w.mail.find((m) => m.to.startsWith(name))!;
    expect(to("ann").subject).toBe("You finished: Read 20 pages a day");
    expect(to("ann").text).toContain("$20 is on its way to the card you paid with.");
    expect(to("ann").text).toContain("Your reward: A group call");
    expect(to("ann").text).not.toContain("example.com/call");
    expect(to("bob").subject).toBe("Your result: Read 20 pages a day");
    expect(to("bob").text).toContain("You did 2 days of 7.");
    expect(to("bob").text).not.toMatch(/\$|reward/);
  });

  it("passes on the reason when a check by hand fails", async () => {
    const c = await w.challenge();
    const ann = await w.person("Ann");
    const a = await w.joinAs(ann, c);
    for (let day = 1; day <= 7; day++) {
      w.day(day);
      await send(ann, a, c, day);
    }
    await w.ctx.db.update(enrolments).set({ auditReason: "Same card" });
    await decideAudit(w.ctx, w.admin, a.id, false, "Two places, one person");
    w.day(11);
    await settleDue(w.ctx);
    expect((await latest()).text).toContain("didn't pass a check by hand.\nReason: Two places, one person");
  });
});

describe("delivery", () => {
  it("keeps the decision and tries again later under the same key", async () => {
    await rejected();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const deliver = w.ctx.mail;
    const keys: string[] = [];
    w.ctx.mail = async (m) => {
      keys.push(m.key);
      throw new Error("down");
    };
    expect(await sendEmails(w.ctx)).toEqual({ sent: 0, failed: 1 });
    // Not straight away, in case another run is still sending it.
    expect(await sendEmails(w.ctx)).toEqual({ sent: 0, failed: 0 });
    w.ctx.mail = deliver;
    w.at("2027-02-01T02:00:00Z");
    expect(await sendEmails(w.ctx)).toEqual({ sent: 1, failed: 0 });
    expect(w.mail[0]!.key).toBe(keys[0]);
  });

  it("doesn't let one bad address hold up the rest, and gives up in the end", async () => {
    const { c } = await rejected();
    const bob = await w.person("Bob");
    const b = await w.joinAs(bob, c);
    await reject((await send(bob, b, c, 1)).id);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const deliver = w.ctx.mail;
    w.ctx.mail = async (m) => (m.to.startsWith("ann") ? Promise.reject(new Error("no such address")) : deliver(m));
    expect(await sendEmails(w.ctx)).toEqual({ sent: 1, failed: 1 });
    let failed = 1;
    for (let hour = 1; hour <= MAX_TRIES + 5; hour++) {
      w.at(new Date(Date.parse("2027-02-01T01:00:00Z") + hour * HOUR).toISOString());
      failed += (await sendEmails(w.ctx)).failed;
    }
    expect(failed).toBe(MAX_TRIES);
  });

  it("clears old emails", async () => {
    await rejected();
    await sendEmails(w.ctx);
    w.at("2027-03-20T00:00:00Z");
    await settleDue(w.ctx);
    // The result is new. The rejection from 1 February is gone.
    expect((await w.ctx.db.select().from(emails)).map((e) => e.key.split(":")[0])).toEqual(["result"]);
  });
});
