import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { decideAudit } from "@/server/appeals";
import { creatorVerdict, submitProof } from "@/server/checkins";
import { participantView } from "@/server/enrolments";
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

describe("a whole challenge", () => {
  it("pays the finisher from the creator's share and leaves everyone else's money alone", async () => {
    const c = await w.challenge();
    const [ann, bob] = [await w.person("Ann"), await w.person("Bob")];
    const [a, b] = [await w.joinAs(ann, c), await w.joinAs(bob, c)];
    for (let day = 1; day <= 7; day++) {
      w.day(day);
      if (day !== 4) await send(ann, a, c, day);
      if (day <= 2) await send(bob, b, c, day);
    }
    w.day(9);
    expect(await settleDue(w.ctx)).toMatchObject({ settled: 0 });
    expect(w.moves).toEqual([]);

    w.day(11);
    await settle();
    expect((await enrolment(a.id)).outcome).toBe("finished");
    expect((await enrolment(b.id)).outcome).toBe("missed");
    expect(w.moves).toHaveLength(3);
    expect(w.moves).toEqual(expect.arrayContaining([
      { kind: "refund", key: `cash_back:${a.id}`, amountCents: 2000 },
      { kind: "transfer", key: `creator_payout:${a.id}`, amountCents: 1520 },
      { kind: "transfer", key: `creator_payout:${b.id}`, amountCents: 3520 },
    ]));

    await settle();
    expect(w.moves).toHaveLength(3);
  });

  it("gives each finisher the same reward however many finish", async () => {
    const paid: number[] = [];
    for (const others of [0, 3]) {
      w = await world();
      const c = await w.challenge();
      const people = await Promise.all(["Ann", ...Array.from({ length: others }, (_, i) => `P${i}`)].map((n) => w.person(n)));
      const joined: Enrolment[] = [];
      for (const p of people) joined.push(await w.joinAs(p, c));
      for (let day = 1; day <= 7; day++) {
        w.day(day);
        await send(people[0]!, joined[0]!, c, day);
      }
      w.day(11);
      await settle();
      paid.push(w.moves.find((m) => m.key === `cash_back:${joined[0]!.id}`)!.amountCents);
    }
    expect(paid).toEqual([2000, 2000]);
  });

  it("retries a failed payout without paying twice", async () => {
    const c = await w.challenge();
    const ann = await w.person("Ann");
    const a = await w.joinAs(ann, c);
    w.day(11);
    w.breakPayments(true);
    expect(await settleDue(w.ctx)).toMatchObject({ settled: 1, failed: 1 });
    w.breakPayments(false);
    expect(await settleDue(w.ctx)).toMatchObject({ done: 1, failed: 0 });
    await settleDue(w.ctx);
    expect(w.moves).toEqual([{ kind: "transfer", key: `creator_payout:${a.id}`, amountCents: 3520 }]);
  });

  it("runs free challenges on points, with nothing in the ledger", async () => {
    const c = await w.challenge({ priceCents: 0, cashBackCents: 0, perks: [{ title: "Early access", points: 10, detail: "SECRET-CODE" }] });
    const ann = await w.person("Ann");
    const a = await w.joinAs(ann, c);
    w.day(1);
    expect((await participantView(w.ctx, ann, a.id))!.perks[0]!.detail).toBeNull();
    const proof = await send(ann, a, c, 1);
    await creatorVerdict(w.ctx, w.creator, proof.id, "approve", "");
    expect((await participantView(w.ctx, ann, a.id))!.perks[0]!.detail).toBe("SECRET-CODE");
    w.day(11);
    await settle();
    expect(await w.ctx.db.select().from(ledger)).toEqual([]);
  });
});
