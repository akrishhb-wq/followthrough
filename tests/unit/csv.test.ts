import { describe, expect, it } from "vitest";
import { csv } from "@/lib/csv";

const cell = (value: string | number | null) => csv([[value]]).slice(1, -2);

describe("csv", () => {
  it("starts with the UTF-8 mark and ends each row the way spreadsheets expect", () => {
    expect(csv([["Name", "Days"], ["Zoë", 3]])).toBe('\uFEFF"Name","Days"\r\n"Zoë",3\r\n');
  });
  it.each(["=1+1", "+61 400", "-2", "@SUM(A1)", "＝1+1", "＋1", "－1", "＠A1"])("makes %s plain text", (value) => {
    expect(cell(value)).toBe(`"'${value}"`);
  });
  it.each(["\t=1+1", "\r=1+1", "\n=1+1", "  =1+1", "\u00a0=1+1", "\uFEFF=1+1"])("isn't fooled by space in front: %j", (value) => {
    expect(cell(value)).toBe(`"'=1+1"`);
  });
  it("keeps quotes, commas and line breaks inside one cell", () => {
    expect(cell('Ann "A", Lee\r\n=1+1')).toBe('"Ann ""A"", Lee =1+1"');
    expect(cell('",=1+1')).toBe('""",=1+1"');
  });
  it("leaves ordinary words and numbers alone", () => {
    expect(cell("Mary-Jane O'Neil")).toBe('"Mary-Jane O\'Neil"');
    expect(cell(20.5)).toBe("20.5");
    expect(cell(null)).toBe('""');
  });
});
