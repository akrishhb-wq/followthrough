import { expect, test } from "@playwright/test";

test("a shared challenge link shows its own title, words and picture", async ({ page, request }) => {
  await page.goto("/");
  const path = (await page.getByRole("link", { name: "One focused hour" }).getAttribute("href"))!;
  await page.goto(`${path}?with=abc123`);
  const tag = (name: string) => page.locator(`meta[property="${name}"], meta[name="${name}"]`).getAttribute("content");
  expect(await tag("og:title")).toBe("One focused hour");
  expect(await tag("og:description")).toContain("Finishers get: $10 back");
  expect(await tag("twitter:card")).toBe("summary_large_image");
  // Nobody's invite code should travel with a preview or a search result.
  expect(await tag("og:url")).toMatch(new RegExp(`${path}$`));
  expect(await page.locator("link[rel=canonical]").getAttribute("href")).toMatch(new RegExp(`${path}$`));
  const picture = await request.get((await tag("og:image"))!);
  expect(picture.headers()["content-type"]).toBe("image/png");
  expect((await picture.body()).length).toBeGreaterThan(5000);
  expect((await request.get("/c/nothing-here/opengraph-image")).status()).toBe(404);
});

test("search engines get a sitemap of open challenges and stay out of private pages", async ({ request }) => {
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain("<loc>http://localhost:3100/rules</loc>");
  expect(sitemap).toMatch(/<loc>http:\/\/localhost:3100\/c\/one-focused-hour-[0-9a-f]{6}<\/loc>/);
  expect(sitemap).not.toMatch(/\/(e|today|api|admin)\b/);
  const robots = await (await request.get("/robots.txt")).text();
  for (const path of ["/api/", "/e/", "/today", "/creator/"]) expect(robots).toContain(`Disallow: ${path}\n`);
  // The site in these tests is a demo, which shouldn't be listed.
  expect(robots).not.toContain("Sitemap:");
});
