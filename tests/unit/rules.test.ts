import { describe, expect, it } from "vitest";
import { codeWord, pickedForAudit } from "@/lib/codeword";
import { feeCents, maxCashBack, pricingProblem, split } from "@/lib/money";
import { progress, type CheckinLike } from "@/lib/progress";
import { settleDecision } from "@/lib/settle";
import { addDays, dayNumber, endsAt, HOUR, isDate, isTimeZone, localHour, startOfDay } from "@/lib/time";

const done = (...days: number[]): CheckinLike[] => days.map((day) => ({ day, taskId: "t", status: "approved" }));
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const run = (checkins: CheckinLike[], today: number, lengthDays = 14, taskCount = 1) => progress({ checkins, today, lengthDays, taskCount });

describe("grace days", () => {
  it("allows one miss a week and still finishes", () => {
    const p = run(done(1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13), 15);
    expect(p.days[3]).toBe("grace");
    expect(p.days[13]).toBe("grace");
    expect(p.finished).toBe(true);
  });
  it("ends the run on a second miss in the same week", () => {
    const p = run(done(1, 2, 5, 6, 7), 8);
    expect(p.days.slice(0, 7)).toEqual(["done", "done", "grace", "missed", "done", "done", "done"]);
    expect(p.onTrack).toBe(false);
  });
  it("resets the allowance each week, so two misses side by side can be fine", () => {
    expect(run(done(...range(1, 6), ...range(9, 14)), 15).finished).toBe(true);
  });
  it("doesn't count today or future days as missed", () => {
    const p = run(done(1), 2);
    expect(p.days[1]).toBe("today");
    expect(p.graceLeft).toBe(1);
  });
  it("needs every task done for a day to count", () => {
    expect(run(done(1), 2, 7, 2).days[0]).toBe("grace");
  });
  it("treats rejected proof on a past day as a miss", () => {
    expect(run([{ day: 1, taskId: "t", status: "rejected" }], 2).days[0]).toBe("grace");
  });
  it("doesn't call it finished while proof is undecided", () => {
    const p = run([...done(...range(1, 13)), { day: 14, taskId: "t", status: "pending" }], 15);
    expect(p.finished).toBe(false);
    expect(p.onTrack).toBe(true);
  });
});

describe("streaks and points", () => {
  it("keeps a streak through a grace day and drops it on a miss", () => {
    expect(run(done(1, 2, 4), 5).streak).toBe(3);
    expect(run(done(1, 2, 5), 6).streak).toBe(1);
    expect(run(done(1, 2), 5).streak).toBe(0);
  });
  it("doesn't drop a streak because today isn't done yet", () => {
    expect(run(done(1, 2, 3), 4).streak).toBe(3);
  });
  it("adds up days, full weeks and finishing", () => {
    expect(run(done(...range(1, 7)), 8).points).toBe(90);
    expect(run(done(...range(1, 14)), 15).points).toBe(140 + 40 + 100);
  });
});

describe("money", () => {
  const pricing = { priceCents: 4000, feeBps: 1200, cashBackCents: 2000 };
  it("accounts for every cent at any price", () => {
    for (let priceCents = 500; priceCents <= 50_000; priceCents += 37) {
      for (const feeBps of [1000, 1200, 1333, 1500]) {
        const cashBackCents = maxCashBack(priceCents, feeBps);
        for (const finished of [true, false]) {
          const s = split({ priceCents, feeBps, cashBackCents }, finished);
          expect(s.platformCents + s.cashBackCents + s.creatorCents).toBe(priceCents);
          expect(s.creatorCents).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });
  it("pays a finisher from the creator's share, not the platform's or anyone else's", () => {
    expect(split(pricing, true)).toEqual({ platformCents: 480, cashBackCents: 2000, creatorCents: 1520 });
    expect(split(pricing, false)).toEqual({ platformCents: 480, cashBackCents: 0, creatorCents: 3520 });
  });
  it("takes only one person's facts, so a pool can't be expressed", () => {
    expect(split.length).toBe(2);
  });
  it("refuses rewards the creator can't cover", () => {
    expect(pricingProblem({ ...pricing, cashBackCents: 3521 })).toMatch(/\$35\.20/);
    expect(pricingProblem({ priceCents: 50_000, feeBps: 1200, cashBackCents: 10_001 })).toMatch(/\$100/);
    expect(pricingProblem({ priceCents: 0, feeBps: 1200, cashBackCents: 100 })).toMatch(/free/);
    expect(pricingProblem({ priceCents: 499, feeBps: 1200, cashBackCents: 0 })).toBeTruthy();
    expect(pricingProblem({ ...pricing, feeBps: 1600 })).toBeTruthy();
    expect(pricingProblem(pricing)).toBeNull();
    expect(() => split({ ...pricing, cashBackCents: 3900 }, true)).toThrow();
  });
  it("rounds fees to whole cents", () => expect(feeCents(999, 1200)).toBe(120));
});

describe("time", () => {
  it("knows the hour somewhere else, including midnight and half hour zones", () => {
    const at = new Date("2027-02-01T13:00:00Z");
    expect([localHour(at, "Australia/Sydney"), localHour(at, "Asia/Kolkata"), localHour(at, "UTC")]).toEqual([0, 18, 13]);
  });
  const sydney = "Australia/Sydney";
  it("uses the challenge's own midnight", () => {
    expect(dayNumber("2027-02-01", sydney, new Date("2027-01-31T12:59:59Z"))).toBe(0);
    expect(dayNumber("2027-02-01", sydney, new Date("2027-01-31T13:00:00Z"))).toBe(1);
  });
  it("handles daylight saving ending and starting", () => {
    expect(startOfDay("2027-04-04", sydney).toISOString()).toBe("2027-04-03T13:00:00.000Z");
    expect(startOfDay("2027-04-05", sydney).toISOString()).toBe("2027-04-04T14:00:00.000Z");
    expect(startOfDay("2027-10-04", sydney).toISOString()).toBe("2027-10-03T13:00:00.000Z");
    expect(startOfDay("2027-03-14", "America/New_York").toISOString()).toBe("2027-03-14T05:00:00.000Z");
    expect(endsAt({ startDate: "2027-04-01", lengthDays: 7, timeZone: sydney }).toISOString()).toBe("2027-04-07T14:00:00.000Z");
  });
  it("checks dates and zones", () => {
    expect(isDate("2027-02-29")).toBe(false);
    expect(isDate("2028-02-29")).toBe(true);
    expect(isTimeZone("Mars/Base")).toBe(false);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("code words", () => {
  it("are stable for one person and day, and differ otherwise", () => {
    expect(codeWord("s", "a", 1)).toBe(codeWord("s", "a", 1));
    expect(new Set(range(1, 30).map((d) => codeWord("s", "a", d))).size).toBeGreaterThan(28);
    expect(codeWord("s", "a", 1)).not.toBe(codeWord("s", "b", 1));
  });
  it("audits close to the promised share", () => {
    const picked = range(1, 20_000).filter((i) => pickedForAudit("s", `e${i}`, 0.05)).length;
    expect(picked).toBeGreaterThan(850);
    expect(picked).toBeLessThan(1150);
  });
});

describe("settling", () => {
  const end = new Date("2027-01-10T00:00:00Z");
  const base = { endsAt: end, finished: true, flaggedPending: 0, openAppeals: 0, lastRejectionAt: null, auditPending: false };
  const after = (hours: number) => new Date(end.getTime() + hours * HOUR);
  it("waits the full 72 hours", () => {
    expect(settleDecision({ ...base, now: after(-1) })).toMatchObject({ ready: false, reason: "running" });
    expect(settleDecision({ ...base, now: after(71.9) })).toMatchObject({ ready: false, reason: "review_window" });
    expect(settleDecision({ ...base, now: after(72) })).toEqual({ ready: true, finished: true });
  });
  it("holds for anything unresolved", () => {
    expect(settleDecision({ ...base, now: after(80), flaggedPending: 1 })).toMatchObject({ reason: "flagged_proof" });
    expect(settleDecision({ ...base, now: after(80), openAppeals: 1 })).toMatchObject({ reason: "appeal_open" });
    expect(settleDecision({ ...base, now: after(80), auditPending: true })).toMatchObject({ reason: "audit" });
  });
  it("gives a late rejection its own 72 hours to appeal", () => {
    const late = { ...base, finished: false, lastRejectionAt: after(70) };
    expect(settleDecision({ ...late, now: after(100) })).toMatchObject({ reason: "appeal_window" });
    expect(settleDecision({ ...late, now: after(142) })).toEqual({ ready: true, finished: false });
  });
});
