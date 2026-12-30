import { describe, expect, it } from "vitest";
import { paged } from "@/lib/paging";

describe("pages of a long list", () => {
  it("cuts a list into pages", () => {
    expect(paged(undefined, 250, 100)).toEqual({ page: 1, pages: 3, total: 250, skip: 0, size: 100 });
    expect(paged("3", 250, 100)).toMatchObject({ page: 3, skip: 200 });
    expect(paged("2", 200, 100).pages).toBe(2);
    expect(paged("1", 0, 100)).toMatchObject({ page: 1, pages: 1, skip: 0 });
  });
  it("lands on a real page whatever the address says", () => {
    for (const asked of ["0", "-1", "abc", "1.5", "1e3", "", ["2", "3"], null, "9".repeat(40)]) expect(paged(asked, 250, 100).page).toBe(1);
    expect(paged("99", 250, 100).page).toBe(3);
  });
});
