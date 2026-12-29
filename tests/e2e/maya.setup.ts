import { test } from "@playwright/test";
import { MAYA, signIn } from "./sign-in";

test("sign Maya in", async ({ page }) => {
  await signIn(page, "maya@example.com");
  await page.context().storageState({ path: MAYA });
});
