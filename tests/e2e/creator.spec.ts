import { expect, test } from "@playwright/test";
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
