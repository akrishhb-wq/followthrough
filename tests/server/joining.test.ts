import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { decideAppeal, decideAudit, requestRefund } from "@/server/appeals";
import { cancelChallenge } from "@/server/challenges";
import { submitProof } from "@/server/checkins";
import { chargeDisputed, confirmPayment, join, leave, participantView } from "@/server/enrolments";
import { enrolments, ledger, type Challenge, type Enrolment, type User } from "@/server/schema";
import { settleDue } from "@/server/settlement";
import { note, world } from "./helpers";

let w: Awaited<ReturnType<typeof world>>;
beforeEach(async () => {
  w = await world();
});

const send = async (user: User, e: Enrolment, c: Challenge, day: number, extra: { photo?: Buffer; note?: string } = { note: note(user.name) }) =>
  submitProof(w.ctx, user, { enrolmentId: e.id, taskId: await w.taskOf(c), day, ...extra });
const enrolment = async (id: string) => (await w.ctx.db.select().from(enrolments).where(eq(enrolments.id, id)))[0]!;
/** The audit is random by design, so clear anyone picked. */
const settle = async () => {
  await settleDue(w.ctx);
  for (const e of await w.ctx.db.select().from(enrolments)) if (e.auditReason && !e.auditResult && !e.outcome) await decideAudit(w.ctx, w.admin, e.id, true, "");
  return settleDue(w.ctx);
};

describe("joining", () => {
  it("needs the rules, an adult, and an open challenge", async () => {
    const c = await w.challenge();
    const ann = await w.person("Ann");
    const input = { challengeId: c.id, acceptedRules: true, adult: true };
    await expect(join(w.ctx, ann, { ...input, acceptedRules: false })).rejects.toThrow(/rules/);
    await expect(join(w.ctx, ann, { ...input, adult: false })).rejects.toThrow(/18/);
    await expect(join(w.ctx, w.creator, input)).rejects.toThrow(/running this/);
    w.day(2);
    await expect(join(w.ctx, ann, input)).rejects.toThrow(/new people/);
  });

  it("doesn't let anyone in before they pay, and records a repeated webhook once", async () => {
    const c = await w.challenge();
    const ann = await w.person("Ann");
    const { enrolment: e, checkoutUrl } = await join(w.ctx, ann, { challengeId: c.id, acceptedRules: true, adult: true });
    expect(await participantView(w.ctx, ann, e.id)).toBeNull();
    const paid = (await w.ctx.payments!.paid(new URL(checkoutUrl!).searchParams.get("session")!))!;
    await confirmPayment(w.ctx, paid);
    await confirmPayment(w.ctx, paid);
    expect(await w.ctx.db.select().from(ledger)).toHaveLength(1);
    expect(w.moves).toEqual([]);
    await confirmPayment(w.ctx, { ...paid, chargeId: "ch_second", paymentIntentId: "pi_second" });
    expect(w.moves).toEqual([{ kind: "refund", key: "duplicate:pi_second", amountCents: 4000 }]);
  });

  it("refunds a payment that lands after the challenge was cancelled", async () => {
    const c = await w.challenge();
    const ann = await w.person("Ann");
    const { checkoutUrl } = await join(w.ctx, ann, { challengeId: c.id, acceptedRules: true, adult: true });
    await cancelChallenge(w.ctx, w.creator, c.id);
    await confirmPayment(w.ctx, (await w.ctx.payments!.paid(new URL(checkoutUrl!).searchParams.get("session")!))!);
    expect(w.moves).toMatchObject([{ kind: "refund", amountCents: 4000 }]);
  });

  it("refunds in full before day 1 and by request after", async () => {
    const c = await w.challenge();
    const [ann, bob] = [await w.person("Ann"), await w.person("Bob")];
    const [a, b] = [await w.joinAs(ann, c), await w.joinAs(bob, c)];
    await leave(w.ctx, ann, a.id);
    expect(w.moves).toEqual([{ kind: "refund", key: `refund:${a.id}`, amountCents: 4000 }]);
    w.day(2);
    await expect(leave(w.ctx, bob, b.id)).rejects.toThrow(/started/);
    await requestRefund(w.ctx, bob, b.id, "The live call never happened.");
    const [appeal] = await w.ctx.db.query.appeals.findMany();
    await expect(decideAppeal(w.ctx, w.creator, appeal!.id, false, "No thanks")).rejects.toThrow(/Admins/);
    await decideAppeal(w.ctx, w.admin, appeal!.id, true, "Fair enough, refunded.");
    expect(w.moves.at(-1)).toEqual({ kind: "refund", key: `refund:${b.id}`, amountCents: 4000 });
    w.day(11);
    await settle();
    expect(w.moves).toHaveLength(2);
  });

  it("holds the payout when one card paid for two people", async () => {
    const c = await w.challenge();
    const [ann, bob] = [await w.person("Ann"), await w.person("Bob")];
    const ids: string[] = [];
    for (const p of [ann, bob]) {
      const { enrolment: e, checkoutUrl } = await join(w.ctx, p, { challengeId: c.id, acceptedRules: true, adult: true });
      const paid = (await w.ctx.payments!.paid(new URL(checkoutUrl!).searchParams.get("session")!))!;
      await confirmPayment(w.ctx, { ...paid, cardFingerprint: "same" });
      ids.push(e.id);
    }
    for (let day = 1; day <= 7; day++) {
      w.day(day);
      for (const [i, p] of [ann, bob].entries()) await send(p, await enrolment(ids[i]!), c, day);
    }
    w.day(11);
    await settleDue(w.ctx);
    expect((await enrolment(ids[1]!)).outcome).toBeNull();
    await decideAudit(w.ctx, w.admin, ids[1]!, false, "Same card, same handwriting.");
    await settleDue(w.ctx);
    expect((await enrolment(ids[1]!)).outcome).toBe("missed");
    expect(w.moves.filter((m) => m.key === `cash_back:${ids[1]}`)).toEqual([]);
  });

  it("stops paying out after a card dispute", async () => {
    const c = await w.challenge();
    const ann = await w.person("Ann");
    const a = await w.joinAs(ann, c);
    await chargeDisputed(w.ctx, `demo_ch_${a.id}`);
    w.day(11);
    await settle();
    expect(w.moves).toEqual([]);
  });

  it("refunds everyone when the creator cancels", async () => {
    const c = await w.challenge();
    for (const n of ["Ann", "Bob", "Cat"]) await w.joinAs(await w.person(n), c);
    w.day(3);
    await expect(cancelChallenge(w.ctx, w.admin, c.id)).rejects.toThrow(/your own/);
    await cancelChallenge(w.ctx, w.creator, c.id);
    expect(w.moves.map((m) => m.amountCents)).toEqual([4000, 4000, 4000]);
  });
});
