import { beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { progress, type CheckinLike } from "@/lib/progress";
import { adminQueue } from "@/server/appeals";
import { openChallenges } from "@/server/challenges";
import { creatorQueue } from "@/server/checkins";
import { dashboard, decisionLog } from "@/server/dashboard";
import { standings } from "@/server/enrolments";
import { auditLog, checkins, type Challenge } from "@/server/schema";
import { settleDue } from "@/server/settlement";
import { world } from "./helpers";

const PEOPLE = 5000;
let w: Awaited<ReturnType<typeof world>>;
let c: Challenge;

/** Reads every page, the way someone pressing Next would. */
async function everyPage<T>(read: (page: string) => Promise<{ rows: T[]; page: { pages: number } }>): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1, pages = 1; page <= pages; page++) {
    const got = await read(String(page));
    all.push(...got.rows);
    pages = got.page.pages;
  }
  return all;
}
const unique = (ids: string[]) => new Set(ids).size;

beforeAll(async () => {
  w = await world();
  const task = (title: string) => ({ title, proof: "note" as const, guide: "What did you do?" });
  c = await w.challenge({ priceCents: 0, cashBackCents: 0, tasks: [task("Read"), task("Write")] });
  const { db } = w.ctx;
  await db.execute(sql`insert into users (id, email, name) select 'u' || i, 'u' || i || '@example.com', 'Person' from generate_series(1, ${PEOPLE}::int) i`);
  await db.execute(sql`insert into enrolments (id, challenge_id, user_id, status, crew, invite_code, rules_accepted_at, audit_reason) select 'e' || i, ${c.id}, 'u' || i, 'active', 'c' || i, 'c' || i, now(), case when i <= 60 then 'Picked' end from generate_series(1, ${PEOPLE}::int) i`);
  // Five days of two tasks, with gaps, waiting proof and rejections spread through it. Everything lands at the same moment, so only ids can settle the order.
  await db.execute(sql`
    insert into checkins (id, enrolment_id, task_id, day, code_word, note, status, route, created_at)
    select 'k' || i || '-' || d || '-' || t.position, 'e' || i, t.id, d, 'x', 'words',
      case when i % 25 = 0 and d = 5 then 'pending' when (i + d) % 13 = 0 then 'rejected' else 'approved' end, 'creator', '2027-02-05T00:00:00Z'
    from generate_series(1, ${PEOPLE}::int) i, generate_series(1, 5) d, tasks t
    where t.challenge_id = ${c.id} and (i * 7 + d * 3 + t.position) % 11 <> 0`);
  w.day(6);
}, 60_000);

describe("a challenge with 5,000 people", () => {
  it("gives everyone the standing their own check ins earn", async () => {
    const table = await standings(w.ctx, c);
    expect(table).toHaveLength(PEOPLE);
    const proof = Map.groupBy(await w.ctx.db.select({ of: checkins.enrolmentId, day: checkins.day, taskId: checkins.taskId, status: checkins.status }).from(checkins), (p) => p.of);
    const wrong = table.filter((s) => {
      const mine = progress({ lengthDays: 7, taskCount: 2, checkins: (proof.get(s.enrolmentId) ?? []) as CheckinLike[], today: 6 });
      return s.days.join() !== mine.days.join() || s.points !== mine.points || s.streak !== mine.streak;
    });
    expect(wrong).toEqual([]);
    expect(new Set(table.map((s) => s.points)).size).toBeGreaterThan(3);
  });

  it("puts each person on one page of the dashboard, in the same order each time", async () => {
    const [one, two] = [await dashboard(w.ctx, w.creator, c.id), await dashboard(w.ctx, w.creator, c.id)];
    expect(one.people.map((p) => p.enrolmentId)).toEqual(two.people.map((p) => p.enrolmentId));
    expect(unique(one.people.map((p) => p.enrolmentId))).toBe(PEOPLE);
  });

  it("shows every waiting proof once", async () => {
    const n = await w.ctx.db.$count(checkins, eq(checkins.status, "pending"));
    const seen = await everyPage((page) => creatorQueue(w.ctx, c.id, page));
    expect(n).toBeGreaterThan(300);
    expect(seen).toHaveLength(n);
    expect(unique(seen.map((q) => q.id))).toBe(n);
  });

  it("shows an admin every appeal, check and decision once", async () => {
    const { db } = w.ctx;
    await db.execute(sql`insert into appeals (id, enrolment_id, kind, reason, created_at) select 'a' || i, 'e' || i, 'refund', 'It never started', '2027-02-05T00:00:00Z' from generate_series(1, 130) i`);
    await db.insert(auditLog).values(Array.from({ length: 120 }, (_, i) => ({ id: `log${i}`, action: "proof.approve", subjectId: "x", createdAt: w.ctx.now() })));
    const appeals = await everyPage(async (page) => { const q = await adminQueue(w.ctx, w.admin, { appeals: page }); return { rows: q.appeals, page: q.appealPage }; });
    expect([appeals.length, unique(appeals.map((a) => a.appeal.id))]).toEqual([130, 130]);
    const checks = await everyPage(async (page) => { const q = await adminQueue(w.ctx, w.admin, { checks: page }); return { rows: q.audits, page: q.checkPage }; });
    expect([checks.length, unique(checks.map((a) => a.id))]).toEqual([60, 60]);
    const log = await everyPage((page) => decisionLog(w.ctx, page));
    expect([log.length, unique(log.map((l) => l.id))]).toEqual([120, 120]);
    await db.execute(sql`delete from appeals`);
  });

  it("settles everyone who isn't waiting on a check by hand", async () => {
    w.day(12);
    const { settled, waiting } = await settleDue(w.ctx);
    expect(settled + waiting).toBe(PEOPLE);
    expect(waiting).toBeLessThanOrEqual(60);
  }, 60_000);
});

it("lists every open challenge once, and doesn't let ones that just closed take up a page", async () => {
  const small = await world();
  const free = { priceCents: 0, cashBackCents: 0 };
  for (let i = 0; i < 14; i++) await small.challenge({ ...free, startDate: "2027-02-01" });
  small.day(1);
  for (let i = 0; i < 15; i++) await small.challenge({ ...free, startDate: "2027-02-05" });
  small.at("2027-02-01T14:00:00Z"); // Just after midnight in Sydney, while it's still the 1st in UTC.
  const first = await openChallenges(small.ctx);
  expect(first.page).toMatchObject({ total: 15, pages: 2 });
  expect(first.rows).toHaveLength(12);
  expect(unique((await everyPage((page) => openChallenges(small.ctx, page))).map((r) => r.challenge.id))).toBe(15);
});
