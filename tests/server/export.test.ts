import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { strFromU8, unzipSync } from "fflate";
import { appealProof } from "@/server/appeals";
import { creatorVerdict, submitProof } from "@/server/checkins";
import { exportZip } from "@/server/export";
import { checkins, enrolments, ledger, type User } from "@/server/schema";
import { note, picture, world } from "./helpers";

let w: Awaited<ReturnType<typeof world>>;
beforeEach(async () => {
  w = await world();
});

async function download(user: User) {
  const files = unzipSync(new Uint8Array(await new Response(await exportZip(w.ctx, user)).arrayBuffer()));
  const text = strFromU8(files["data.json"]!);
  return { files, text, data: JSON.parse(text) };
}
const photoTask = { tasks: [{ title: "Read 20 pages", proof: "photo" as const, guide: "Show the book" }] };

describe("download my data", () => {
  it("has the person's proof, photos, appeals and money", async () => {
    const c = await w.challenge(photoTask);
    const ann = await w.person("Ann");
    const a = await w.joinAs(ann, c);
    const taskId = await w.taskOf(c);
    for (const day of [1, 2]) {
      w.day(day);
      await submitProof(w.ctx, ann, { enrolmentId: a.id, taskId, day, photo: await picture(day) });
    }
    const [first, second] = await w.ctx.db.select().from(checkins).orderBy(checkins.day);
    await creatorVerdict(w.ctx, w.creator, first!.id, "reject", "No book in sight");
    await appealProof(w.ctx, ann, first!.id, "The book is on the left");

    const { files, data } = await download(ann);
    expect(data.account).toMatchObject({ email: "ann@example.com", name: "Ann" });
    const [mine] = data.challengesJoined;
    expect(mine.proof).toMatchObject([
      { day: 1, status: "rejected", reason: "No book in sight", photo: `photos/${c.slug}/day-01-task-1.jpg` },
      { day: 2, status: "pending", decidedBy: null, photo: `photos/${c.slug}/day-02-task-1.jpg` },
    ]);
    expect(mine.appeals).toMatchObject([{ day: 1, reason: "The book is on the left", status: "open" }]);
    expect(mine.money).toMatchObject([{ kind: "sale", amountCents: 4000, status: "done" }]);
    expect(Object.keys(files).sort()).toEqual(["data.json", mine.proof[0].photo, mine.proof[1].photo]);
    expect(Buffer.from(files[mine.proof[1].photo]!).equals(second!.photo!)).toBe(true);
  });

  it("leaves out other people, locked rewards and cheating signals", async () => {
    const c = await w.challenge({ perks: [{ title: "Book list", points: 50, detail: "secret-perk" }] });
    const [ann, bob] = [await w.person("Ann"), await w.person("Bob")];
    const a = await w.joinAs(ann, c);
    const b = await w.joinAs(bob, c, a.inviteCode);
    const taskId = await w.taskOf(c);
    w.day(1);
    const same = note("bobs-own-words");
    await submitProof(w.ctx, bob, { enrolmentId: b.id, taskId, day: 1, note: same });
    await submitProof(w.ctx, ann, { enrolmentId: a.id, taskId, day: 1, note: note("anns-own-words") });
    await w.ctx.db.update(checkins).set({ flags: ["secret-flag"] }).where(eq(checkins.enrolmentId, a.id));
    await w.ctx.db.update(enrolments).set({ auditReason: "secret-audit" }).where(eq(enrolments.id, a.id));
    await w.ctx.db.insert(ledger).values({ key: "creator_payout:test", enrolmentId: a.id, kind: "creator_payout", amountCents: 1234, status: "done" });

    const { text } = await download(ann);
    expect(text).toContain("anns-own-words");
    for (const hidden of ["bobs-own-words", "bob@", "Bob", b.id, "secret-", "https://example.com/call", "creator_payout", "1234,"]) expect(text).not.toContain(hidden);

    const creator = await download(w.creator);
    expect(creator.data.challengesCreated).toMatchObject([{ rewardDetail: "https://example.com/call", perks: [{ detail: "secret-perk" }], payouts: [{ amountCents: 1234 }] }]);
    for (const hidden of ["own-words", "ann@", "bob@", a.id, b.id]) expect(creator.text).not.toContain(hidden);
  });

  it("shows a finisher the reward they unlocked", async () => {
    const c = await w.challenge();
    const ann = await w.person("Ann");
    const a = await w.joinAs(ann, c);
    await w.ctx.db.update(enrolments).set({ outcome: "finished" }).where(eq(enrolments.id, a.id));
    expect((await download(ann)).data.challengesJoined[0].rewardDetail).toBe("https://example.com/call");
  });

  it("works for a new account, and once photos have been deleted", async () => {
    const ann = await w.person("Ann");
    expect((await download(ann)).data).toMatchObject({ challengesJoined: [], challengesCreated: [], emails: [] });
    const c = await w.challenge(photoTask);
    const a = await w.joinAs(ann, c);
    w.day(1);
    await submitProof(w.ctx, ann, { enrolmentId: a.id, taskId: await w.taskOf(c), day: 1, photo: await picture(1) });
    await w.ctx.db.update(checkins).set({ photo: null });
    const { files, data } = await download(ann);
    expect(data.challengesJoined[0].proof[0].photo).toBeNull();
    expect(Object.keys(files)).toEqual(["data.json"]);
  });
});
