import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { deleteAccount } from "@/server/account";
import { cancelChallenge, challengeBySlug, challengeToCopy, createChallenge } from "@/server/challenges";
import { dashboard } from "@/server/dashboard";
import { sendEmails } from "@/server/emails";
import { exportData } from "@/server/export";
import { askToHear, interestCount, isInterested, stopAsking } from "@/server/interest";
import { emails, interests, type Challenge } from "@/server/schema";
import { settleDue } from "@/server/settlement";
import { world } from "./helpers";

let w: Awaited<ReturnType<typeof world>>;
let c: Challenge;
beforeEach(async () => {
  w = await world();
  c = await w.challenge({ priceCents: 0, cashBackCents: 0 });
});

const runAgain = async (over: object = {}) => {
  const { key, ...copy } = await challengeToCopy(w.ctx, w.creator, c.id);
  return createChallenge(w.ctx, w.creator, { ...copy, startDate: "2027-03-01", ...over }, key);
};

describe("asking to hear when a challenge runs again", () => {
  it("opens once joining has closed, and counts each person once", async () => {
    const ann = await w.person("Ann");
    w.day(1);
    await expect(askToHear(w.ctx, ann, c.id)).rejects.toThrow("still join");
    w.day(2);
    await askToHear(w.ctx, ann, c.id);
    await askToHear(w.ctx, ann, c.id);
    expect(await isInterested(w.ctx, ann, c.id)).toBe(true);
    expect((await dashboard(w.ctx, w.creator, c.id)).interested).toBe(1);
    await stopAsking(w.ctx, ann, c.id);
    expect(await isInterested(w.ctx, ann, c.id)).toBe(false);
  });

  it("isn't for the creator, or for a challenge that doesn't exist", async () => {
    w.day(2);
    await expect(askToHear(w.ctx, w.creator, c.id)).rejects.toThrow("running this one");
    await expect(askToHear(w.ctx, w.admin, "nope")).rejects.toThrow("won't run again");
  });

  it("emails everyone once when the creator runs it again, then forgets them", async () => {
    w.day(2);
    const [ann, bob, cat] = [await w.person("Ann"), await w.person("Bob"), await w.person("Cat")];
    for (const p of [ann, bob, cat]) await askToHear(w.ctx, p, c.id);
    await stopAsking(w.ctx, cat, c.id);
    w.day(8);
    const again = await runAgain({ title: "Read\n10 pages" });
    await sendEmails(w.ctx);
    expect(w.mail.map((m) => m.to).sort()).toEqual([ann.email, bob.email]);
    expect(w.mail[0]).toMatchObject({ subject: "Running again: Read 10 pages" });
    expect(w.mail[0]!.text).toContain('hear when "Read 20 pages a day" runs again');
    expect(w.mail[0]!.text).toContain("Read 10 pages\n7 days from Mon, 1 Mar. Free.");
    expect(w.mail[0]!.text).toContain(`/c/${again.slug}`);
    expect(await interestCount(w.ctx, c.id)).toBe(0);
    await runAgain();
    await sendEmails(w.ctx);
    expect(w.mail).toHaveLength(2);
  });

  it("tells nobody when publishing fails, or starts from someone else's or an unfinished challenge", async () => {
    w.day(2);
    await askToHear(w.ctx, await w.person("Ann"), c.id);
    w.day(8);
    const copy = await challengeToCopy(w.ctx, w.creator, c.id);
    const input = { ...copy, startDate: "2027-03-01" };
    await expect(createChallenge(w.ctx, w.creator, { ...input, title: "Lose 5kg" }, c.id)).rejects.toThrow(/weight/);
    await expect(createChallenge(w.ctx, w.admin, input, c.id)).rejects.toThrow("once it's over");
    w.day(3);
    await expect(createChallenge(w.ctx, w.creator, input, c.id)).rejects.toThrow("once it's over");
    // A new challenge that isn't a copy says nothing to them.
    await createChallenge(w.ctx, w.creator, input);
    expect(await interestCount(w.ctx, c.id)).toBe(1);
    expect(await w.ctx.db.select().from(emails)).toEqual([]);
  });

  it("goes with the account, whether it's theirs or the creator's", async () => {
    await cancelChallenge(w.ctx, w.creator, c.id);
    const [ann, bob] = [await w.person("Ann"), await w.person("Bob")];
    await askToHear(w.ctx, ann, c.id);
    await askToHear(w.ctx, bob, c.id);
    expect((await exportData(w.ctx, ann)).data.waitingToHearAbout).toEqual([{ challenge: c.title, askedAt: w.ctx.now() }]);
    await deleteAccount(w.ctx, ann, ann.email);
    expect(await interestCount(w.ctx, c.id)).toBe(1);
    await deleteAccount(w.ctx, w.creator, w.creator.email);
    expect(await w.ctx.db.select().from(interests)).toEqual([]);
  });

  it("can't be asked of a creator who has left", async () => {
    const ann = await w.person("Ann");
    await w.joinAs(ann, c);
    await cancelChallenge(w.ctx, w.creator, c.id);
    await deleteAccount(w.ctx, w.creator, w.creator.email);
    expect((await challengeBySlug(w.ctx, c.slug))!.creatorGone).toBe(true);
    await expect(askToHear(w.ctx, ann, c.id)).rejects.toThrow("won't run again");
  });

  it("forgets people after a year", async () => {
    w.day(2);
    await askToHear(w.ctx, await w.person("Ann"), c.id);
    w.at("2028-01-31T00:00:00Z");
    await settleDue(w.ctx);
    expect(await w.ctx.db.select().from(interests).where(eq(interests.challengeId, c.id))).toHaveLength(1);
    w.at("2028-02-03T00:00:00Z");
    await settleDue(w.ctx);
    expect(await w.ctx.db.select().from(interests)).toEqual([]);
  });
});
