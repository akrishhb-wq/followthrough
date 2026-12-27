import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";

/** Tests run together, and a newer code for the same person cancels an older one. If that happens, ask again, as a person would. */
async function signIn(page: Page, email: string, name?: string, tries = 3) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Email me a code" }).click();
  const code = await page.getByText(/your code is/).locator("strong").innerText();
  await page.getByLabel("Code").fill(code);
  await page.getByRole("button", { name: "Sign in" }).click();
  const cancelled = page.locator("main [role=alert]").filter({ hasText: /That code (isn't right|has expired)/ });
  await expect(cancelled.or(page.getByRole("button", { name: "Sign out" }))).toBeVisible();
  if (tries > 1 && (await cancelled.isVisible())) return signIn(page, email, name, tries - 1);
  if (name) {
    await page.getByLabel("Name").fill(name);
    await page.getByRole("button", { name: "Continue" }).click();
  }
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await expect(page).not.toHaveURL(/login|welcome/);
}

test("a new person pays, joins and can leave with a refund", async ({ page }) => {
  await signIn(page, `new-${Date.now()}@example.com`, "Alex");
  await page.goto("/");
  await page.getByRole("link", { name: "One focused hour" }).click();
  await page.getByLabel(/I've read this/).check();
  await page.getByLabel(/18 or over/).check();
  await page.getByRole("button", { name: /Pay \$25 and join/ }).click();
  await expect(page).toHaveURL(/\/e\//);
  await expect(page.getByText(/^Starts/)).toBeVisible();
  page.on("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Leave this challenge" }).click();
  await expect(page.getByText(/\$25 was sent back/)).toBeVisible();
});

test("daily proof goes from camera to creator approval, and the creator can download the people", async ({ page, browser }) => {
  await signIn(page, "sam@example.com");
  await page.getByRole("link", { name: "Read 20 pages a day" }).click();
  await expect(page.locator(".code")).toHaveText(/^\w+ \w+$/);
  await page.getByRole("button", { name: "Open camera" }).click();
  await expect.poll(() => page.locator("video").evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Take photo" }).click();
  await page.getByRole("button", { name: "Send proof" }).click();
  await expect(page.getByText(/^Sent\./)).toBeVisible();

  const other = await browser.newContext();
  const creator = await other.newPage();
  await signIn(creator, "maya@example.com");
  await creator.goto("/creator");
  await creator.getByRole("link", { name: "Read 20 pages a day" }).click();
  const item = creator.locator("li", { hasText: "Sam, day 11" });
  await expect.poll(() => item.getByAltText("Proof photo").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await item.getByRole("button", { name: "Approve" }).click();
  await expect(item).toHaveCount(0);

  const [download] = await Promise.all([creator.waitForEvent("download"), creator.getByRole("link", { name: "Download as CSV" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^read-20-pages-a-day-[0-9a-f]{6}-\d{4}-\d\d-\d\d\.csv$/);
  const lines = (await readFile(await download.path(), "utf8")).trimEnd().split("\r\n");
  expect(lines[0]).toMatch(/^\uFEFF"Name","Joined","Standing"/);
  expect(lines).toHaveLength(13);
  const address = (await creator.getByRole("link", { name: "Download as CSV" }).getAttribute("href"))!;
  expect((await page.request.get(address)).status()).toBe(404);
  await other.close();

  await page.reload();
  await expect(page.getByText(/Done for today/)).toBeVisible();
});

test("a creator can't publish a weight loss challenge, and can publish a safe one", async ({ page }) => {
  page.on("dialog", (d) => d.accept());
  await signIn(page, "theo@example.com");
  await page.goto("/creator/new");
  await page.getByLabel("Title").fill("Lose 5kg by reading");
  await page.getByLabel("Something else for finishers").fill("A thank you call");
  await page.getByRole("button", { name: "Publish challenge" }).click();
  await expect(page.locator("main [role=alert]")).toContainText("can't be about losing weight");
  await expect(page.getByLabel("Something else for finishers")).toHaveValue("A thank you call");
  await page.getByLabel("Title").fill("Read before bed");
  await page.getByRole("button", { name: "Publish challenge" }).click();
  await expect(page).toHaveURL(/\/creator\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Read before bed" })).toBeVisible();
});

test("asking for too many sign in codes says when to try again @phone", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(`many-${Date.now()}@example.com`);
  for (let i = 0; i < 5; i++) {
    await page.getByRole("button", { name: "Email me a code" }).click();
    await expect(page.getByText(/your code is/)).toBeVisible();
    await page.getByRole("button", { name: "Use another email" }).click();
  }
  await page.getByRole("button", { name: "Email me a code" }).click();
  await expect(page.locator("main [role=alert]")).toHaveText(/^Too many codes requested\. Try again in \d+ minutes\.$/);
});

test("daily reminders can be turned off and on @phone", async ({ page }) => {
  await signIn(page, "ruby@example.com");
  await page.goto("/today");
  await page.getByRole("button", { name: "Turn off reminders" }).click();
  await expect(page.getByText("Daily reminders are off.")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Turn on reminders" }).click();
  await expect(page.getByText(/We'll email you at 6 pm/)).toBeVisible();
  await page.goto("/stop/not-a-real-link");
  await expect(page.getByText(/That link doesn't work/)).toBeVisible();
});

test("someone can download their own data @phone", async ({ page }, info) => {
  const email = info.project.name === "phone" ? "lena@example.com" : "omar@example.com";
  await signIn(page, email);
  await page.goto("/today");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download my data" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^followthrough-\d{4}-\d\d-\d\d\.zip$/);
  const files = unzipSync(new Uint8Array(await readFile(await download.path())));
  expect(JSON.parse(strFromU8(files["data.json"]!)).account.email).toBe(email);
  expect(Object.keys(files).filter((f) => f.endsWith(".jpg")).length).toBeGreaterThan(0);
});

test("someone can delete their account @phone", async ({ page }, info) => {
  const email = `leaving-${info.project.name}-${Date.now()}@example.com`;
  await signIn(page, email, "Kit");
  await page.goto("/today");
  await page.getByRole("link", { name: "Delete my account" }).click();
  await page.getByLabel("Type your email to confirm").fill("someone@example.com");
  await page.getByRole("button", { name: "Delete my account" }).click();
  await expect(page.locator("main [role=alert]")).toHaveText("That isn't the email for this account.");
  await page.getByLabel("Type your email to confirm").fill(email);
  await page.getByRole("button", { name: "Delete my account" }).click();
  await expect(page.getByRole("heading", { name: "Your account is deleted" })).toBeVisible();
  await page.goto("/today");
  await expect(page).toHaveURL(/\/login/);
});

test("private pages and jobs stay private", async ({ page, request }) => {
  await page.goto("/today");
  await expect(page).toHaveURL(/\/login\?next=%2Ftoday/);
  expect((await request.get("/api/cron")).status()).toBe(401);
  expect((await request.get("/api/cron/reminders")).status()).toBe(401);
  expect((await request.get("/api/cron/reminders", { headers: { authorization: "Bearer e2e-cron" } })).status()).toBe(200);
  expect((await request.post("/api/stop/not-a-real-link")).status()).toBe(404);
  expect((await request.get("/api/photo/anything")).status()).toBe(404);
  expect((await request.get("/api/export", { maxRedirects: 0 })).headers()["location"]).toBe("/login?next=%2Ftoday");
  expect((await request.get("/api/people/anything", { maxRedirects: 0 })).headers()["location"]).toBe("/login?next=%2Fcreator%2Fanything");
  expect((await request.get("/api/cron", { headers: { authorization: "Bearer e2e-cron" } })).status()).toBe(200);
  await signIn(page, "priya@example.com");
  expect((await page.goto("/admin"))?.status()).toBe(404);
});

test("pages fit the screen and log no errors @phone", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await signIn(page, "maya@example.com");
  await page.goto("/creator");
  const dashboard = (await page.getByRole("link", { name: "Read 20 pages a day" }).getAttribute("href"))!;
  for (const path of [dashboard, "/", "/today", "/creator", "/creator/new", "/delete", "/review", "/rules", "/terms", "/privacy"]) {
    await page.goto(path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0);
  }
  expect(errors).toEqual([]);
});
