import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** Automatic checks for contrast, names, headings and landmarks, with every folded part open. */
export async function check(page: Page, path: string) {
  await page.goto(path);
  await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  expect.soft(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), path).toEqual([]);
}
