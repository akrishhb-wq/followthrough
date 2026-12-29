import { expect, it } from "vitest";
import { cut } from "@/lib/format";

it("shortens only what doesn't fit, and never splits an emoji", () => {
  expect(cut("A group call", 12)).toBe("A group call");
  expect(cut("A group call with Maya", 9)).toBe("A group…");
  expect(cut("📚📚📚📚", 3)).toBe("📚📚…");
  expect(cut("Two\nlines", 20)).toBe("Two lines");
});
