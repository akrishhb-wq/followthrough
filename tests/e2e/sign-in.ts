import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";

/** Several tests need Maya, and one email only gets five codes an hour. So she signs in once and they share it. */
export const MAYA = ".data/maya.json";
export async function asMaya(page: Page) {
  await page.context().addCookies(JSON.parse(await readFile(MAYA, "utf8")).cookies);
}

/** Tests run together, and a newer code for the same person cancels an older one. If that happens, ask again, as a person would. */
export async function signIn(page: Page, email: string, name?: string, tries = 3) {
  // Everyone gets their own address, or the whole run shares one connection's limit on codes.
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `10.${Array.from({ length: 3 }, () => Math.floor(Math.random() * 256)).join(".")}` });
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Email me a code" }).click();
  const code = await page.getByText(/your code is/).locator("strong").innerText();
  await page.getByLabel("Code").fill(code);
  await page.getByRole("button", { name: "Sign in" }).click();
  const cancelled = page.locator("main [role=alert]").filter({ hasText: /That code (isn't right|has expired)/ });
  await expect(cancelled.or(page.getByRole("button", { name: "Sign out" }))).toBeVisible();
  if (tries > 1 && (await cancelled.isVisible())) return signIn(page, email, name, tries - 1);
  if (name && page.url().includes("/welcome")) {
    await page.getByLabel("Name").fill(name);
    await page.getByRole("button", { name: "Continue" }).click();
  }
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await expect(page).not.toHaveURL(/login|welcome/);
}
