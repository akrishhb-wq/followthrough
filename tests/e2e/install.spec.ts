import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { signIn } from "./sign-in";

test("phones can add the app to the home screen @phone", async ({ page, request }) => {
  await page.goto("/");
  const manifest = await (await request.get((await page.locator("link[rel=manifest]").getAttribute("href"))!)).json();
  expect(manifest).toMatchObject({ name: "Followthrough", display: "standalone", start_url: "/today" });
  const icons = manifest.icons.map((i: { src: string; sizes: string }) => [i.src, i.sizes]);
  for (const [src, sizes] of [...icons, [await page.locator("link[rel=apple-touch-icon]").getAttribute("href"), "180x180"]]) {
    const { width, height } = await sharp(await (await request.get(src)).body()).metadata();
    expect(`${width}x${height}`, src).toBe(sizes);
  }
  // The browser's own list of reasons it couldn't be installed. Test windows are always private ones, which is the only reason allowed.
  const { installabilityErrors } = await (await page.context().newCDPSession(page)).send("Page.getInstallabilityErrors");
  expect(installabilityErrors.map((e) => e.errorId).filter((e) => e !== "in-incognito")).toEqual([]);
});

test("coming back to the app later shows the page as it is now, and keeps what was typed @phone", async ({ page }) => {
  await signIn(page, `back-${test.info().project.name}-${Date.now()}@example.com`, "Before");
  await page.clock.install();
  await page.goto("/today");
  const other = await page.context().newPage();
  await other.goto("/welcome");
  await other.getByLabel("Name").fill("After");
  await other.getByRole("button", { name: "Continue" }).click();
  await expect(other.getByRole("heading", { name: "Finish the challenge" }).or(other.getByRole("heading", { name: "Hi After" }))).toBeVisible();

  const see = (state: string) => page.evaluate((s) => {
    Object.defineProperty(document, "visibilityState", { value: s, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
  await see("hidden");
  await page.clock.fastForward("01:00");
  await see("visible");
  await expect(page.getByRole("heading", { name: "Hi Before" })).toBeVisible();
  await see("hidden");
  await page.clock.fastForward("10:00");
  await see("visible");
  await expect(page.getByRole("heading", { name: "Hi After" })).toBeVisible();

  await page.goto("/creator/new");
  await page.getByLabel("Title").fill("Half written");
  await other.goto("/creator");
  await other.getByRole("button", { name: "Set up payouts" }).click();
  await expect(other.getByText(/^Payouts are set up/)).toBeVisible();
  await expect(page.getByText(/^To charge for this/)).toBeVisible();
  await see("hidden");
  await page.clock.fastForward("10:00");
  await see("visible");
  await expect(page.getByText(/^To charge for this/)).toHaveCount(0);
  await expect(page.getByLabel("Title")).toHaveValue("Half written");
});
