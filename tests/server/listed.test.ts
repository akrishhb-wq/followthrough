import { expect, it } from "vitest";
import { cancelChallenge, listedChallenges } from "@/server/challenges";
import { settleDue } from "@/server/settlement";
import { world } from "./helpers";

it("lists open and running challenges for search engines, not cancelled or finished ones", async () => {
  const w = await world();
  const free = { priceCents: 0, cashBackCents: 0 };
  const [short, long, cancelled] = [await w.challenge(free), await w.challenge({ ...free, lengthDays: 30 }), await w.challenge(free)];
  await cancelChallenge(w.ctx, w.creator, cancelled.id);
  w.day(3);
  expect((await listedChallenges(w.ctx)).map((c) => c.slug).sort()).toEqual([short.slug, long.slug].sort());
  w.day(12);
  await settleDue(w.ctx);
  expect((await listedChallenges(w.ctx)).map((c) => c.slug)).toEqual([long.slug]);
});
