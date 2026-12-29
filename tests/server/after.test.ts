import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { decideAudit } from "@/server/appeals";
import { submitProof } from "@/server/checkins";
import { creatorChallenges, dashboard, paidFinishRate } from "@/server/dashboard";
import { leave, participantView, shareCard, setShared } from "@/server/enrolments";
import { checkins, enrolments, type Challenge, type Enrolment, type User } from "@/server/schema";
import { settleDue } from "@/server/settlement";
import { note, world } from "./helpers";

let w: Awaited<ReturnType<typeof world>>;
beforeEach(async () => {
  w = await world();
});

const send = async (user: User, e: Enrolment, c: Challenge, day: number, extra: { photo?: Buffer; note?: string } = { note: note(user.name) }) =>
  submitProof(w.ctx, user, { enrolmentId: e.id, taskId: await w.taskOf(c), day, ...extra });
/** The audit is random by design, so clear anyone picked. */
const settle = async () => {
  await settleDue(w.ctx);
  for (const e of await w.ctx.db.select().from(enrolments)) if (e.auditReason && !e.auditResult && !e.outcome) await decideAudit(w.ctx, w.admin, e.id, true, "");
  return settleDue(w.ctx);
};

describe("after the finish", () => {
  it("shows the reward only to finishers, and shares only with permission", async () => {
    const c = await w.challenge({ priceCents: 0, cashBackCents: 0 });
    const ann = await w.person("Ann");
    const a = await w.joinAs(ann, c);
    for (let day = 1; day <= 7; day++) {
      w.day(day);
      await send(ann, a, c, day);
    }
    expect((await participantView(w.ctx, ann, a.id))!.rewardDetail).toBeNull();
    await expect(setShared(w.ctx, ann, a.id, true)).rejects.toThrow(/confirmed/);
    w.day(11);
    await settle();
    expect((await participantView(w.ctx, ann, a.id))!.rewardDetail).toBe("https://example.com/call");
    expect(await shareCard(w.ctx, a.id)).toBeNull();
    await setShared(w.ctx, ann, a.id, true);
    expect(await shareCard(w.ctx, a.id)).toMatchObject({ name: "Ann" });
  });

  it("gives the creator honest numbers", async () => {
    const c = await w.challenge();
    const [ann, bob] = [await w.person("Ann"), await w.person("Bob")];
    const [a, b] = [await w.joinAs(ann, c), await w.joinAs(bob, c)];
    for (let day = 1; day <= 4; day++) {
      w.day(day);
      await send(ann, a, c, day);
      if (day === 1) await send(bob, b, c, day);
    }
    const d = await dashboard(w.ctx, w.creator, c.id);
    expect(d.dropOff).toEqual({ day: 3, people: 1 });
    expect(d.onTrack).toBe(1);
    expect(d.daily.slice(0, 5).map((x) => x.checkedIn)).toEqual([2, 1, 1, 1, null]);
    expect(d.money).toEqual({ salesCents: 8000, feeCents: 960, rewardCents: 2000, paidOutCents: 0 });
    const empty = await w.challenge({ startDate: "2027-02-10" });
    const list = await creatorChallenges(w.ctx, w.creator);
    expect(list.find((r) => r.challenge.id === c.id)).toMatchObject({ joined: 2, waiting: 5, today: 4 });
    expect(list.find((r) => r.challenge.id === empty.id)).toMatchObject({ joined: 0, waiting: 0 });
    await expect(dashboard(w.ctx, ann, c.id)).rejects.toThrow(/your own/);
  });

  it("works out the finish rate from final results", async () => {
    const c = await w.challenge();
    const names = ["Ann", "Bob", "Cat", "Dan"];
    const people = await Promise.all(names.map((n) => w.person(n)));
    const places: Enrolment[] = [];
    for (const p of people) places.push(await w.joinAs(p, c));
    for (let day = 1; day <= 7; day++) {
      w.day(day);
      // Dan stops after day 2, so day 4 is the miss that counts.
      for (const [i, p] of people.entries()) if (i < 3 || day <= 2) await send(p, places[i]!, c, day);
    }
    // Ann and Cat are approved. Bob's proof is still waiting.
    for (const i of [0, 2, 3]) await w.ctx.db.update(checkins).set({ status: "approved", decidedAt: w.ctx.now() }).where(eq(checkins.enrolmentId, places[i]!.id));
    w.day(8);
    expect(await dashboard(w.ctx, w.creator, c.id)).toMatchObject({ finished: 2, dropOff: { day: 4, people: 1 } });
    expect(await paidFinishRate(w.ctx)).toEqual({ finished: 0, people: 0 });

    // Cat did every day but fails the check by hand.
    await w.ctx.db.update(enrolments).set({ auditReason: "Same card", auditResult: "failed" }).where(eq(enrolments.id, places[2]!.id));
    w.day(12);
    await settle();
    expect(await dashboard(w.ctx, w.creator, c.id)).toMatchObject({ finished: 2, dropOff: { day: 4, people: 1 } });
    expect((await creatorChallenges(w.ctx, w.creator))[0]).toMatchObject({ joined: 4, finished: 2 });
    expect(await paidFinishRate(w.ctx)).toEqual({ finished: 2, people: 4 });
  });

  it("leaves refunds and free challenges out of the paid finish rate", async () => {
    const [paid, free] = [await w.challenge(), await w.challenge({ priceCents: 0, cashBackCents: 0 })];
    const [ann, bob] = [await w.person("Ann"), await w.person("Bob")];
    await w.joinAs(ann, free);
    await leave(w.ctx, bob, (await w.joinAs(bob, paid)).id);
    w.day(12);
    await settle();
    expect(await paidFinishRate(w.ctx)).toEqual({ finished: 0, people: 0 });
  });
});
