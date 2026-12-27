import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { deleteAccount } from "@/server/account";
import { creatorVerdict, submitProof } from "@/server/checkins";
import { leave } from "@/server/enrolments";
import { peopleCsv } from "@/server/people";
import { enrolments, type Challenge, type User } from "@/server/schema";
import { settleDue } from "@/server/settlement";
import { note, world } from "./helpers";

let w: Awaited<ReturnType<typeof world>>;
beforeEach(async () => {
  w = await world();
});

const HEADINGS = '"Name","Joined","Standing","Days done","Streak","Points","Result final","Cash back (AUD)","Cash back sent","Reward"';
async function rows(c: Challenge) {
  const [head, ...lines] = (await peopleCsv(w.ctx, w.creator, c.id)).body.slice(1).trimEnd().split("\r\n");
  expect(head).toBe(HEADINGS);
  return lines;
}
async function prove(c: Challenge, user: User, enrolmentId: string, days: number) {
  const taskId = await w.taskOf(c);
  for (let day = 1; day <= days; day++) {
    w.day(day);
    const proof = await submitProof(w.ctx, user, { enrolmentId, taskId, day, note: note(user.name) });
    await creatorVerdict(w.ctx, w.creator, proof.id, "approve", "");
  }
}
/** One in twenty is picked for a check by hand. Decide it, so the test doesn't depend on a random id. */
const check = (id: string, auditResult: "passed" | "failed") => w.ctx.db.update(enrolments).set({ auditReason: "secret-audit", auditResult }).where(eq(enrolments.id, id));

describe("a creator's list of people", () => {
  it("shows days as they go, and rewards only once results are final", async () => {
    const c = await w.challenge();
    const [ann, bob] = [await w.person("Ann"), await w.person("Bob")];
    const a = await w.joinAs(ann, c);
    await w.joinAs(bob, c);
    await check(a.id, "passed");
    await prove(c, ann, a.id, 7);
    w.day(8);
    expect(await rows(c)).toEqual([
      expect.stringMatching(/^"Ann","2027-01-31","Finished",7,7,\d+,"","","",""$/),
      '"Bob","2027-01-31","Dropped off",0,0,0,"","","",""',
    ]);

    w.breakPayments(true);
    w.day(12);
    await settleDue(w.ctx);
    expect((await rows(c))[0]).toMatch(/,"2027-02-12",20,"","A group call"$/);
    w.breakPayments(false);
    w.day(13);
    await settleDue(w.ctx);
    const [first, second] = await rows(c);
    expect(first).toMatch(/,"2027-02-12",20,"2027-02-13","A group call"$/);
    expect(second).toBe('"Bob","2027-01-31","Dropped off",0,0,0,"2027-02-12",0,"",""');
  });

  it("doesn't call someone on track after they fail a check by hand", async () => {
    const c = await w.challenge();
    const ann = await w.person("Ann");
    const a = await w.joinAs(ann, c);
    await check(a.id, "failed");
    await prove(c, ann, a.id, 7);
    w.day(15);
    await settleDue(w.ctx);
    expect((await rows(c))[0]).toMatch(/^"Ann","2027-01-31","Dropped off",7,7,\d+,"2027-02-15",0,"",""$/);
  });

  it("makes a name that looks like a formula safe", async () => {
    const c = await w.challenge();
    await w.joinAs(await w.person("Eve", { name: '=HYPERLINK("https://example.com")' }), c);
    expect((await rows(c))[0]).toMatch(/^"'=HYPERLINK\(""https:\/\/example\.com""\)",/);
  });

  it("is only for the creator, and leaves out private details and people who left", async () => {
    const c = await w.challenge();
    const [ann, bob, cat] = [await w.person("Ann"), await w.person("Bob"), await w.person("Cat")];
    const a = await w.joinAs(ann, c);
    await leave(w.ctx, bob, (await w.joinAs(bob, c)).id);
    await w.joinAs(cat, c);
    await deleteAccount(w.ctx, cat, cat.email);
    await check(a.id, "passed");
    for (const user of [ann, bob, w.admin]) await expect(peopleCsv(w.ctx, user, c.id)).rejects.toThrow("your own challenges");
    const { name, body } = await peopleCsv(w.ctx, w.creator, c.id);
    expect(name).toBe(`${c.slug}-2027-01-31.csv`);
    expect(await rows(c)).toHaveLength(1);
    for (const hidden of ["@example.com", "secret-audit", a.id, a.inviteCode, "example.com/call"]) expect(body).not.toContain(hidden);
  });
});
