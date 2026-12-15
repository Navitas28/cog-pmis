import { expect, test } from "@playwright/test";
import { login } from "./helpers";

/**
 * Help is for test companies only (ADR 0028). A browser left on /help by a tester keeps that path as the login
 * screen's `next`; the next person to sign in there, in a company that is not a test company, lands on the portfolio.
 */
test("signing in to a company that is not a test company from a stale /help link lands on the portfolio", async ({ page }) => {
  await page.goto("/help");
  await expect(page).toHaveURL(/\/login\?next=%2Fhelp$/);
  await login(page);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText("Help is not available")).toHaveCount(0);
});
