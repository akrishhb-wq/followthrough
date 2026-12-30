import { expect, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { check } from "./check";
import { signIn } from "./sign-in";

test("a creator fixes the words, gets locked once someone joins, and runs it again @phone", async ({ page, browser }) => {
  page.on("dialog", (d) => d.accept());
  await signIn(page, `creator-${test.info().project.name}-${Date.now()}@example.com`, "Bea");
  await page.goto("/creator/new?template=mornings");
  await page.getByText("Add a perk").first().click();
  await page.getByLabel("Perk", { exact: true }).first().fill("Reading list");
  await page.getByLabel("How they claim it").first().fill("https://example.com/list");
  await page.getByLabel("Title").fill("No fone before 9");
  await page.getByRole("button", { name: "Publish challenge" }).click();
  await expect(page.getByRole("heading", { name: "No fone before 9" })).toBeVisible();
  const dashboard = page.url();

  await check(page, `${dashboard}/edit`);
  await page.goto(dashboard);
  await page.getByRole("link", { name: "Edit the words" }).click();
  await page.getByLabel("Title").fill("No phone before 10");
  await page.getByLabel("What should the writing show?").fill("What did you do instead?");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: "No phone before 10" })).toBeVisible();
  await page.getByRole("link", { name: "See the public page" }).click();
  await expect(page.getByText("Written proof: What did you do instead?")).toBeVisible();

  const other = await browser.newContext();
  const friend = await other.newPage();
  await signIn(friend, `friend-${test.info().project.name}-${Date.now()}@example.com`, "Fay");
  await friend.goto(page.url());
  await friend.getByLabel(/I've read this/).check();
  // The creator changes something while Fay is still reading.
  await page.goto(`${dashboard}/edit`);
  await page.getByLabel("Title").fill("No phone before 9");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: "No phone before 9" })).toBeVisible();
  await friend.getByRole("button", { name: "Join for free" }).click();
  await expect(friend.locator("main [role=alert]")).toContainText("read it again");
  await friend.reload();
  await expect(friend.getByRole("heading", { name: "No phone before 9" })).toBeVisible();
  await friend.getByLabel(/I've read this/).check();
  await friend.getByRole("button", { name: "Join for free" }).click();
  await expect(friend).toHaveURL(/\/e\//);
  expect((await friend.goto(`${dashboard}/edit`))?.status()).toBe(404);
  await other.close();

  await page.goto(`${dashboard}/edit`);
  await expect(page.getByRole("heading", { name: "The words are locked" })).toBeVisible();
  await page.goto(dashboard);
  await expect(page.getByRole("link", { name: "Edit the words" })).toHaveCount(0);
  await page.getByText("Cancel this challenge").click();
  await page.getByRole("button", { name: "Cancel challenge" }).click();
  await page.getByRole("link", { name: "Run it again" }).click();
  await expect(page.getByRole("heading", { name: "Run it again" })).toBeVisible();
  await check(page, page.url());
  await expect(page.getByLabel("Title")).toHaveValue("No phone before 9");
  await expect(page.getByLabel("What should the proof show?").first()).toHaveValue("What did you do instead?");
  await expect(page.getByLabel("Perk", { exact: true }).first()).toHaveValue("Reading list");
  await page.getByRole("button", { name: "Publish challenge" }).click();
  await expect(page).not.toHaveURL(new RegExp(`${dashboard}|/new`));
  await expect(page.getByRole("heading", { name: "No phone before 9" })).toBeVisible();
  await expect(page.getByText(/^Starts/)).toBeVisible();
});

test("someone too late asks to hear about the next one, and the creator runs it again @phone", async ({ page, browser }) => {
  page.on("dialog", (d) => d.accept());
  const tag = `${test.info().project.name}-${Date.now()}`;
  await signIn(page, `again-${tag}@example.com`, "Rae");
  await page.goto("/creator/new?template=mornings");
  await page.getByRole("button", { name: "Publish challenge" }).click();
  await expect(page).toHaveURL(/\/creator\/[0-9a-f-]{36}$/);
  const dashboard = page.url();
  const shared = (await page.getByRole("link", { name: "See the public page" }).getAttribute("href"))!;
  await page.getByText("Cancel this challenge").click();
  await page.getByRole("button", { name: "Cancel challenge" }).click();
  await expect(page.getByText(/^Cancelled/)).toBeVisible();

  const other = await browser.newContext();
  const late = await other.newPage();
  await late.goto(shared);
  await expect(late.getByRole("link", { name: "Sign in to hear about the next one" })).toBeVisible();
  await signIn(late, `late-${tag}@example.com`, "Lou");
  await late.goto(shared);
  await late.getByRole("button", { name: "Email me if it runs again" }).click();
  await expect(late.getByText("We'll email you once if Rae runs it again.")).toBeVisible();
  await expect(late.getByRole("status")).toHaveText(/You're on the list\./);
  await check(late, shared);
  await late.getByRole("button", { name: "Take me off the list" }).click();
  await late.getByRole("button", { name: "Email me if it runs again" }).click();
  await expect(late.getByRole("button", { name: "Take me off the list" })).toBeVisible();

  await page.goto(dashboard);
  await expect(page.getByText("1 person wants to hear when you run it again.")).toBeVisible();
  await page.getByRole("link", { name: "Run it again" }).click();
  await page.getByLabel("Title").fill("Phone free mornings");
  await page.getByRole("button", { name: "Publish challenge" }).click();
  await expect(page.getByRole("heading", { name: "Phone free mornings" })).toBeVisible();
  await page.goto(dashboard);
  await expect(page.getByText(/to hear when you run it again/)).toHaveCount(0);

  await late.goto(shared);
  await expect(late.getByRole("button", { name: "Email me if it runs again" })).toBeVisible();
  const files = unzipSync(new Uint8Array(await (await late.request.get("/api/export")).body()));
  expect(JSON.parse(strFromU8(files["data.json"]!)).emails).toMatchObject([{ subject: "Running again: Phone free mornings" }]);
  await other.close();
});

test("a challenge with one place fills up, and the next person can ask to hear about another @phone", async ({ page, browser }) => {
  page.on("dialog", (d) => d.accept());
  const tag = `${test.info().project.name}-${Date.now()}`;
  await signIn(page, `small-${tag}@example.com`, "Ivy");
  await page.goto("/creator/new?template=mornings");
  await page.getByLabel("Places").fill("1");
  await page.getByRole("button", { name: "Publish challenge" }).click();
  await expect(page).toHaveURL(/\/creator\/[0-9a-f-]{36}$/);
  await expect(page.getByText("0 of 1")).toBeVisible();
  const shared = (await page.getByRole("link", { name: "See the public page" }).getAttribute("href"))!;

  const [one, two] = [await browser.newContext(), await browser.newContext()];
  const [first, second] = [await one.newPage(), await two.newPage()];
  await signIn(first, `first-${tag}@example.com`, "Max");
  await first.goto(shared);
  await expect(first.getByText("1 left")).toBeVisible();
  await first.getByLabel(/I've read this/).check();
  await signIn(second, `second-${tag}@example.com`, "Zoe");
  await second.goto(shared);
  await second.getByLabel(/I've read this/).check();
  await first.getByRole("button", { name: "Join for free" }).click();
  await expect(first).toHaveURL(/\/e\//);
  // Zoe still has the page open from before the last place went.
  await second.getByRole("button", { name: "Join for free" }).click();
  await expect(second.locator("main [role=alert]")).toHaveText("This challenge is full.");
  await check(second, shared);
  await second.getByRole("button", { name: "Email me if it runs again" }).click();
  await expect(second.getByText("We'll email you once if Ivy runs it again.")).toBeVisible();

  first.on("dialog", (d) => d.accept());
  await first.getByRole("button", { name: "Leave this challenge" }).click();
  await expect(first.getByText("You left this challenge.")).toBeVisible();
  await second.goto(shared);
  await expect(second.getByRole("button", { name: "Join for free" })).toBeVisible();
  await Promise.all([one.close(), two.close()]);
});

test("a long list of open challenges has pages", async ({ page }) => {
  page.on("dialog", (d) => d.accept());
  await signIn(page, `many-${Date.now()}@example.com`, "Uma");
  for (let i = 0; i < 12; i++) {
    await page.goto("/creator/new?template=mornings");
    await page.getByRole("button", { name: "Publish challenge" }).click();
    await expect(page).toHaveURL(/\/creator\/[0-9a-f-]{36}$/);
  }
  await check(page, "/");
  const pages = page.getByRole("navigation", { name: "Open challenges pages" });
  await expect(pages).toContainText(/^1 to 12 of \d+Next$/);
  await pages.getByRole("link", { name: "Next" }).click();
  await expect(page).toHaveURL(/\/\?page=2#open$/);
  await expect(pages).toContainText(/^Previous13 to /);
  await pages.getByRole("link", { name: "Previous" }).click();
  await expect(pages).toContainText(/^1 to 12 of/);
});
