import { expect, test, type Page } from "@playwright/test";
import { check } from "./check";
import { signIn } from "./sign-in";

const linkTo = async (page: Page, on: string, name: string) => {
  await page.goto(on);
  return (await page.getByRole("link", { name }).first().getAttribute("href"))!;
};

test("public pages pass the accessibility checks @phone", async ({ page }) => {
  const challenge = await linkTo(page, "/", "One focused hour");
  for (const path of ["/", challenge, "/login", "/creator", "/rules", "/terms", "/privacy", "/stop/not-a-real-link", "/nowhere"]) await check(page, path);
});

test("a participant's pages pass the accessibility checks @phone", async ({ page }) => {
  await signIn(page, "chloe@example.com");
  const place = await linkTo(page, "/today", "Read 20 pages a day");
  const challenge = await linkTo(page, "/", "One focused hour");
  for (const path of [place, challenge, "/today", "/review", "/welcome", "/delete"]) await check(page, path);
});

test("a creator's pages pass the accessibility checks @phone", async ({ page }) => {
  await signIn(page, "maya@example.com");
  const dashboard = await linkTo(page, "/creator", "Read 20 pages a day");
  for (const path of [dashboard, "/creator", "/creator/new"]) await check(page, path);
});

test("the admin page passes the accessibility checks @phone", async ({ page }) => {
  await signIn(page, "admin@example.com", "Admin");
  await check(page, "/admin");
});

test("proof can be sent with only a keyboard, and the result is read aloud", async ({ page }) => {
  await signIn(page, "kai@example.com");
  await page.getByRole("link", { name: "Read 20 pages a day" }).click();
  const section = page.getByRole("region", { name: "Read 20 pages", exact: true });
  await expect(section.getByRole("button", { name: "Open camera" })).toBeVisible();
  await page.reload();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to the content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(section.getByRole("button", { name: "Open camera" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(section.getByRole("button", { name: "Take photo" })).toBeFocused();
  await expect.poll(() => page.locator("video").evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0);
  await page.keyboard.press("Enter");
  await expect(section.getByRole("button", { name: "Send proof" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(section.getByText(/^Sent\./)).toBeVisible();
  await expect(page.getByRole("status")).toHaveText(/Proof sent\./);
  await expect(section).toBeFocused();
});

test("a mistake keeps the keyboard where it was", async ({ page }) => {
  const email = `slip-${Date.now()}@example.com`;
  await signIn(page, email, "Slip");
  await page.goto("/delete");
  await page.getByLabel("Type your email to confirm").fill("someone@example.com");
  await page.getByRole("button", { name: "Delete my account" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("main [role=alert]")).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete my account" })).toBeFocused();
});
