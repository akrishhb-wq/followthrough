import { describe, expect, it } from "vitest";
import { screen } from "@/lib/screening";
import { TEMPLATES } from "@/lib/templates";

describe("screening", () => {
  it.each([
    ["Lose 5kg by summer", "weight"],
    ["LOSE  WEIGHT with me", "weight"],
    ["Drop 10 pounds in 14 days", "weight"],
    ["Fat-loss sprint", "weight"],
    ["w\u200beight loss", "weight"],
    ["Intermittent fasting month", "diet"],
    ["Skip breakfast every day", "diet"],
    ["My 21 day diet", "diet"],
    ["75 Hard with friends", "extreme"],
    ["Run 15 km every day", "extreme"],
    ["Run 8 miles a day", "extreme"],
    ["3 hours of gym each morning", "extreme"],
    ["Earn $5,000 a month by day 30", "claims"],
    ["This cures anxiety", "claims"],
    ["Guaranteed results", "claims"],
    ["Finishers split the pot", "gambling"],
    ["Win our prize draw", "gambling"],
  ])("blocks %s", (text, topic) => {
    expect(screen(text).map((i) => i.topic)).toContain(topic);
  });

  it.each([
    "Read 20 pages a day",
    "Run 5 km a day at an easy pace",
    "Read faster by practising",
    "Two hours of study, no phone",
    "A 7 day digital diet: no social media",
    "Don't lose track of time",
    "Pot a plant and water it each day",
    "Write 300 words every day",
    "Save $5 a day in a jar",
  ])("allows %s", (text) => {
    expect(screen(text)).toEqual([]);
  });

  it("passes every template we ship", () => {
    for (const t of TEMPLATES) expect(screen(t.title, t.summary, ...t.tasks.flatMap((x) => [x.title, x.guide]))).toEqual([]);
  });
});
