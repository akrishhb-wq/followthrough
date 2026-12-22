import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { appealProof, decideAppeal, decideAudit } from "@/server/appeals";
import { creatorVerdict, peerVerdict, photoFor, reviewQueue, submitProof } from "@/server/checkins";
import { checkins, enrolments, reviews, type Challenge, type Enrolment, type User } from "@/server/schema";
import { settleDue } from "@/server/settlement";
import { note, picture, world } from "./helpers";

let w: Awaited<ReturnType<typeof world>>;
beforeEach(async () => {
  w = await world();
});

const send = async (user: User, e: Enrolment, c: Challenge, day: number, extra: { photo?: Buffer; note?: string } = { note: note(user.name) }) =>
  submitProof(w.ctx, user, { enrolmentId: e.id, taskId: await w.taskOf(c), day, ...extra });
const status = async (id: string) => (await w.ctx.db.select().from(checkins).where(eq(checkins.id, id)))[0]!;
const enrolment = async (id: string) => (await w.ctx.db.select().from(enrolments).where(eq(enrolments.id, id)))[0]!;
/** The audit is random by design, so clear anyone picked. */
const settle = async () => {
  await settleDue(w.ctx);
  for (const e of await w.ctx.db.select().from(enrolments)) if (e.auditReason && !e.auditResult && !e.outcome) await decideAudit(w.ctx, w.admin, e.id, true, "");
  return settleDue(w.ctx);
};

describe("proof", () => {
  let c: Challenge;
  let people: User[];
  let joined: Enrolment[];
  const setup = async (names: string[], proof: "photo" | "note" = "note") => {
    c = await w.challenge({ tasks: [{ title: "Read", proof, guide: "Show the book" }] });
    people = [];
    joined = [];
    for (const n of names) {
      people.push(await w.person(n));
      joined.push(await w.joinAs(people.at(-1)!, c));
    }
    w.day(1);
  };

  it("only takes today's, once", async () => {
    await setup(["Ann"]);
    await expect(send(people[0]!, joined[0]!, c, 2)).rejects.toThrow(/new day/);
    await send(people[0]!, joined[0]!, c, 1);
    await expect(send(people[0]!, joined[0]!, c, 1)).rejects.toThrow(/already sent/);
    await expect(send(w.admin, joined[0]!, c, 1)).rejects.toThrow(/not in this/);
  });

  it("goes to three people outside the crew, and two agreeing decides it", async () => {
    await setup(["Ann", "Bob", "Cat", "Dan"]);
    const friend = await w.person("Friend");
    const f = await w.joinAs(friend, c, joined[0]!.inviteCode);
    expect(f.crew).toBe(joined[0]!.crew);
    const proof = await send(people[0]!, joined[0]!, c, 1);
    expect(proof.route).toBe("peers");
    const assigned = (await w.ctx.db.select().from(reviews)).map((r) => r.reviewerId);
    expect(assigned).toHaveLength(3);
    expect(assigned).not.toContain(friend.id);
    expect(assigned).not.toContain(people[0]!.id);
    await expect(peerVerdict(w.ctx, friend, proof.id, "approve")).rejects.toThrow(/isn't yours/);
    expect(JSON.stringify(await reviewQueue(w.ctx, people[1]!))).not.toContain("Ann@");
    await peerVerdict(w.ctx, people[1]!, proof.id, "reject");
    expect((await status(proof.id)).status).toBe("pending");
    await peerVerdict(w.ctx, people[2]!, proof.id, "approve");
    await peerVerdict(w.ctx, people[3]!, proof.id, "approve");
    expect((await status(proof.id)).status).toBe("approved");
    const agreed = await w.ctx.db.select().from(reviews).where(and(eq(reviews.checkinId, proof.id), eq(reviews.agreed, false)));
    expect(agreed.map((r) => r.reviewerId)).toEqual([people[1]!.id]);
  });

  it("goes to the creator when there aren't enough people", async () => {
    await setup(["Ann", "Bob"]);
    expect((await send(people[0]!, joined[0]!, c, 1)).route).toBe("creator");
  });

  it("lets the photo check approve, but never reject", async () => {
    await setup(["Ann", "Bob"], "photo");
    w.ctx.judge = async () => ({ approve: true, confidence: 0.95, reason: "Open book, code words readable" });
    expect(await send(people[0]!, joined[0]!, c, 1, { photo: await picture(1) })).toMatchObject({ status: "approved", route: "ai" });
    w.ctx.judge = async () => ({ approve: false, confidence: 0.99, reason: "No book" });
    expect(await send(people[1]!, joined[1]!, c, 1, { photo: await picture(2) })).toMatchObject({ status: "pending", route: "creator" });
  });

  it("flags a reused photo even after recompression, and skips the automatic check", async () => {
    await setup(["Ann", "Bob"], "photo");
    w.ctx.judge = async () => ({ approve: true, confidence: 1, reason: "fine" });
    await send(people[0]!, joined[0]!, c, 1, { photo: await picture(1) });
    const copy = await send(people[1]!, joined[1]!, c, 1, { photo: await picture(1, 45) });
    expect(copy).toMatchObject({ status: "pending", route: "creator" });
    expect(copy.flags).toHaveLength(1);
    w.day(11);
    await settleDue(w.ctx);
    expect((await enrolment(joined[1]!.id)).outcome).toBeNull();
    expect((await enrolment(joined[0]!.id)).outcome).toBe("missed");
  });

  it("refuses files that aren't photos and blank shots", async () => {
    await setup(["Ann"], "photo");
    await expect(send(people[0]!, joined[0]!, c, 1, { photo: Buffer.from("<script>") })).rejects.toThrow(/couldn't be read/);
    const sharp = (await import("sharp")).default;
    const black = await sharp({ create: { width: 300, height: 300, channels: 3, background: "#000" } }).jpeg().toBuffer();
    await expect(send(people[0]!, joined[0]!, c, 1, { photo: black })).rejects.toThrow(/blank/);
  });

  it("keeps photos private", async () => {
    await setup(["Ann", "Bob"], "photo");
    const proof = await send(people[0]!, joined[0]!, c, 1, { photo: await picture(3) });
    expect(await photoFor(w.ctx, people[0]!, proof.id)).toBeInstanceOf(Buffer);
    expect(await photoFor(w.ctx, w.creator, proof.id)).toBeInstanceOf(Buffer);
    expect(await photoFor(w.ctx, people[1]!, proof.id)).toBeNull();
    w.day(11);
    await settle();
    w.day(45);
    await settleDue(w.ctx);
    expect(await photoFor(w.ctx, people[0]!, proof.id)).toBeNull();
  });

  it("lets a person retry after a rejection, then appeal, and the platform decides", async () => {
    await setup(["Ann"]);
    const [ann, a] = [people[0]!, joined[0]!];
    const first = await send(ann, a, c, 1);
    await expect(creatorVerdict(w.ctx, w.creator, first.id, "reject", "")).rejects.toThrow(/why/);
    await creatorVerdict(w.ctx, w.creator, first.id, "reject", "No page number");
    const second = await send(ann, a, c, 1);
    expect(second).toMatchObject({ id: first.id, attempts: 2, status: "pending" });
    await creatorVerdict(w.ctx, w.creator, first.id, "reject", "Still no page number");
    await appealProof(w.ctx, ann, first.id, "The page number is in the first line.");
    await expect(appealProof(w.ctx, ann, first.id, "Asking a second time please.")).rejects.toThrow(/already appealed/);
    const [appeal] = await w.ctx.db.query.appeals.findMany();
    await decideAppeal(w.ctx, w.admin, appeal!.id, true, "It is there.");
    expect((await status(first.id)).status).toBe("approved");
  });

  it("closes appeals after 72 hours", async () => {
    await setup(["Ann"]);
    const proof = await send(people[0]!, joined[0]!, c, 1);
    await creatorVerdict(w.ctx, w.creator, proof.id, "reject", "No page number");
    w.at("2027-02-04T01:00:01Z");
    await expect(appealProof(w.ctx, people[0]!, proof.id, "I only just saw this one.")).rejects.toThrow(/72 hours/);
  });
});
