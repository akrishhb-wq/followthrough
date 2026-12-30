import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { challengeToCopy, openChallenges, placesLeft } from "@/server/challenges";
import { confirmPayment, join, leave, participantView } from "@/server/enrolments";
import { askToHear, isInterested } from "@/server/interest";
import { enrolments, ledger, type Challenge, type User } from "@/server/schema";
import { settleDue } from "@/server/settlement";
import { world } from "./helpers";

let w: Awaited<ReturnType<typeof world>>;
let ann: User, bob: User, cat: User;
beforeEach(async () => {
  w = await world();
  [ann, bob, cat] = [await w.person("Ann"), await w.person("Bob"), await w.person("Cat")];
});

const free = { priceCents: 0, cashBackCents: 0 };
const left = (c: Challenge, user?: User) => placesLeft(w.ctx, w.ctx.db, c, user?.id);
/** Opens a checkout without paying yet. Call the result to pay. */
const checkout = async (user: User, c: Challenge) => {
  const { enrolment, checkoutUrl } = await join(w.ctx, user, { challengeId: c.id, acceptedRules: true, adult: true });
  const paid = (await w.ctx.payments!.paid(new URL(checkoutUrl!).searchParams.get("session")!))!;
  return { id: enrolment.id, pay: () => confirmPayment(w.ctx, paid) };
};

describe("a limit on places", () => {
  it("is a whole number, or nothing at all", async () => {
    for (const places of [0, -1, 2.5, NaN, 10_001]) await expect(w.challenge({ places })).rejects.toThrow("Check the places");
    const open = await w.challenge(free);
    expect(await left(open)).toBeNull();
    const c = await w.challenge({ ...free, places: 5 });
    w.day(8);
    expect((await challengeToCopy(w.ctx, w.creator, c.id)).places).toBe(5);
  });

  it("turns people away once it's full, and opens again when someone leaves", async () => {
    const c = await w.challenge({ ...free, places: 2 });
    const a = await w.joinAs(ann, c);
    expect((await openChallenges(w.ctx)).rows[0]).toMatchObject({ joined: 1, left: 1 });
    await w.joinAs(bob, c);
    expect((await openChallenges(w.ctx)).rows[0]).toMatchObject({ joined: 2, left: 0 });
    await expect(w.joinAs(cat, c)).rejects.toThrow("full");
    await leave(w.ctx, ann, a.id);
    await w.joinAs(cat, c);
    expect(await left(c)).toBe(0);
  });

  it("opens the interest list when it's full, and takes off anyone who then gets in", async () => {
    const c = await w.challenge({ ...free, places: 1 });
    await expect(askToHear(w.ctx, bob, c.id)).rejects.toThrow("still join");
    const a = await w.joinAs(ann, c);
    await askToHear(w.ctx, bob, c.id);
    await askToHear(w.ctx, cat, c.id);
    await leave(w.ctx, ann, a.id);
    await w.joinAs(bob, c);
    expect(await isInterested(w.ctx, bob, c.id)).toBe(false);
    expect(await isInterested(w.ctx, cat, c.id)).toBe(true);
  });

  it("keeps a place while someone pays, and lets them come back to it", async () => {
    const c = await w.challenge({ places: 1 });
    await checkout(ann, c);
    expect(await left(c, bob)).toBe(0);
    expect(await left(c, ann)).toBe(1);
    await expect(checkout(bob, c)).rejects.toThrow("full");
    w.at("2027-01-31T00:30:00Z");
    const again = await checkout(ann, c);
    // The second checkout has its own full time.
    w.at("2027-01-31T01:00:00Z");
    await expect(checkout(bob, c)).rejects.toThrow("full");
    await again.pay();
    expect(w.moves).toEqual([]);
    w.at("2027-01-31T09:00:00Z");
    expect(await left(c, bob)).toBe(0);
  });

  it("lets the place go when nobody pays, and refunds a payment that then arrives too late", async () => {
    const c = await w.challenge({ places: 1 });
    const slow = await checkout(ann, c);
    w.at("2027-01-31T00:36:00Z");
    const quick = await checkout(bob, c);
    await slow.pay();
    await slow.pay();
    await quick.pay();
    expect(w.moves).toEqual([{ kind: "refund", key: `refund:${slow.id}`, amountCents: 4000 }]);
    expect((await participantView(w.ctx, ann, slow.id))!.tooLate).toBe(true);
    expect((await participantView(w.ctx, bob, quick.id))!.tooLate).toBe(false);
    expect((await w.ctx.db.select().from(ledger).where(eq(ledger.kind, "sale")))).toHaveLength(2);
  });

  it("still gives a late payer their place if it's free", async () => {
    const c = await w.challenge({ places: 1 });
    const slow = await checkout(ann, c);
    w.at("2027-01-31T02:00:00Z");
    await slow.pay();
    expect((await participantView(w.ctx, ann, slow.id))!.enrolment.status).toBe("active");
    expect(w.moves).toEqual([]);
  });

  it("never clears out a checkout that was just opened again", async () => {
    const c = await w.challenge({ startDate: "2027-02-10" });
    await checkout(ann, c);
    w.at("2027-02-01T23:50:00Z");
    const again = await checkout(ann, c);
    w.at("2027-02-02T00:05:00Z");
    await settleDue(w.ctx);
    await again.pay();
    expect(await w.ctx.db.select({ status: enrolments.status }).from(enrolments)).toEqual([{ status: "active" }]);
  });
});
