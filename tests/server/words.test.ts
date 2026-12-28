import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { canEditWords, cancelChallenge, challengeBySlug, challengeToCopy, challengeWords, createChallenge, editWords, postNudge, wordsVersion, type WordsInput } from "@/server/challenges";
import { dashboard } from "@/server/dashboard";
import { join, leave } from "@/server/enrolments";
import { challenges, tasks, type Challenge } from "@/server/schema";
import { world } from "./helpers";

let w: Awaited<ReturnType<typeof world>>;
let c: Challenge;
beforeEach(async () => {
  w = await world();
  c = await w.challenge({ perks: [{ title: "Reading list", points: 50, detail: "https://example.com/list" }] });
});

const words = async (over: Partial<WordsInput> = {}): Promise<WordsInput> => {
  const now = await challengeWords(w.ctx, w.creator, c.id);
  const { title, summary, reward, rewardDetail } = now.challenge;
  return { title, summary, reward, rewardDetail, tasks: now.tasks.map((t) => ({ id: t.id, title: t.title, guide: t.guide })), perks: now.perks.map((p) => ({ id: p.id, title: p.title, detail: p.detail })), ...over };
};
const saved = async () => (await w.ctx.db.select().from(challenges).where(eq(challenges.id, c.id)))[0]!;

describe("editing a challenge's words", () => {
  it("changes the words, keeps the link, and leaves everything else alone", async () => {
    const before = await words();
    await editWords(w.ctx, w.creator, c.id, {
      ...before,
      title: "Read 10 pages a day",
      tasks: [{ ...before.tasks[0]!, title: "Read 10 pages", proof: "photo", position: 7 }],
      perks: [{ ...before.perks[0]!, title: "My reading list", points: 10 }],
      priceCents: 500,
      cashBackCents: 0,
      startDate: "2027-03-01",
      status: "settled",
      creatorId: w.admin.id,
    });
    expect(await saved()).toEqual({ ...c, title: "Read 10 pages a day", editedAt: w.ctx.now() });
    const shown = (await challengeBySlug(w.ctx, c.slug))!;
    expect(shown.tasks).toMatchObject([{ title: "Read 10 pages", proof: "note", position: 0 }]);
    expect(shown.perks).toMatchObject([{ title: "My reading list", points: 50 }]);
  });

  it("checks edited words the way it checks new ones", async () => {
    await expect(editWords(w.ctx, w.creator, c.id, await words({ summary: "Lose 5kg while reading" }))).rejects.toThrow(/weight/);
    await expect(editWords(w.ctx, w.creator, c.id, await words({ rewardDetail: "You're in the prize draw" }))).rejects.toThrow(/prize draw/);
    await expect(editWords(w.ctx, w.creator, c.id, await words({ title: " " }))).rejects.toThrow(/Check the title/);
    c = await w.challenge({ cashBackCents: 0 });
    await expect(editWords(w.ctx, w.creator, c.id, await words({ reward: "" }))).rejects.toThrow(/finisher reward/);
    expect((await saved()).editedAt).toBeNull();
  });

  it("belongs to the creator, and can't reach into another challenge", async () => {
    await expect(editWords(w.ctx, w.admin, c.id, await words())).rejects.toThrow(/your own/);
    const other = await w.challenge();
    const mine = await words();
    await expect(editWords(w.ctx, w.creator, c.id, { ...mine, tasks: [{ id: await w.taskOf(other), title: "Changed", guide: "Changed" }] })).rejects.toThrow(/out of date/);
    await expect(editWords(w.ctx, w.creator, c.id, { ...mine, perks: [] })).rejects.toThrow(/out of date/);
    expect((await w.ctx.db.select().from(tasks).where(eq(tasks.challengeId, other.id)))[0]!.title).toBe("Read 20 pages");
  });

  it("locks once anyone has joined, started to pay, or left", async () => {
    const mine = await words();
    expect(await canEditWords(w.ctx, c)).toBe(true);
    const ann = await w.person("Ann");
    const { enrolment } = await join(w.ctx, ann, { challengeId: c.id, acceptedRules: true, adult: true });
    expect(await canEditWords(w.ctx, c)).toBe(false);
    await expect(editWords(w.ctx, w.creator, c.id, mine)).rejects.toThrow(/locked/);
    await w.joinAs(ann, c);
    await leave(w.ctx, ann, enrolment.id);
    await expect(editWords(w.ctx, w.creator, c.id, mine)).rejects.toThrow(/locked/);
  });

  it("locks when the challenge is cancelled or stops taking people", async () => {
    const mine = await words();
    w.day(2);
    await expect(editWords(w.ctx, w.creator, c.id, mine)).rejects.toThrow(/isn't taking new people/);
    w.day(0);
    await cancelChallenge(w.ctx, w.creator, c.id);
    await expect(editWords(w.ctx, w.creator, c.id, mine)).rejects.toThrow(/isn't taking new people/);
  });

  it("won't let someone join on words they haven't seen", async () => {
    const ann = await w.person("Ann");
    const input = { challengeId: c.id, acceptedRules: true, adult: true };
    const old = wordsVersion(c);
    await editWords(w.ctx, w.creator, c.id, await words({ title: "Read 10 pages a day" }));
    await expect(join(w.ctx, ann, { ...input, version: old })).rejects.toThrow(/read it again/);
    const { enrolment } = await join(w.ctx, ann, { ...input, version: wordsVersion(await saved()) });
    expect(enrolment.status).toBe("pending_payment");
  });
});

describe("copying a challenge", () => {
  it("brings the challenge across but not its dates, people or posts", async () => {
    await expect(challengeToCopy(w.ctx, w.creator, c.id)).rejects.toThrow(/once it's over/);
    await w.joinAs(await w.person("Ann"), c);
    await postNudge(w.ctx, w.creator, c.id, "Keep going", "");
    w.day(8);
    const { key, ...copy } = await challengeToCopy(w.ctx, w.creator, c.id);
    expect(key).toBe(c.id);
    const again = await createChallenge(w.ctx, w.creator, { ...copy, startDate: "2027-03-01" });
    expect(again).toEqual({ ...c, id: again.id, slug: again.slug, createdAt: again.createdAt, startDate: "2027-03-01" });
    expect(again.id).not.toBe(c.id);
    expect(again.slug).not.toBe(c.slug);
    const shown = (await challengeBySlug(w.ctx, again.slug))!;
    expect(shown.joined).toBe(0);
    expect(shown.tasks).toMatchObject([{ title: "Read 20 pages", proof: "note", guide: "What did you read?" }]);
    expect(shown.perks).toMatchObject([{ title: "Reading list", points: 50 }]);
    expect((await dashboard(w.ctx, w.creator, again.id)).nudges).toEqual([]);
  });

  it("works for a cancelled one, and only for its creator", async () => {
    await cancelChallenge(w.ctx, w.creator, c.id);
    expect((await challengeToCopy(w.ctx, w.creator, c.id)).rewardDetail).toBe("https://example.com/call");
    await expect(challengeToCopy(w.ctx, w.admin, c.id)).rejects.toThrow(/your own/);
  });
});
