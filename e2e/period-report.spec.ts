import { expect, test } from "@playwright/test";
import { login, reportText, watchConsole } from "./helpers";

/**
 * Period report (backlog C7, ADR 0017) on the seeded closed period: read-only, so safe on the demo database.
 * The site engineer gets the customer version only; the project manager gets both.
 */
async function openClosedPeriod(page: import("@playwright/test").Page) {
  await page.getByRole("link", { name: "Whitefield Residences", exact: true }).click();
  await page.getByRole("link", { name: "Period reviews" }).click();
  await page.getByRole("combobox", { name: "Period", exact: true }).click();
  await page.getByRole("option").filter({ hasText: "Closed" }).first().click();
  await expect(page.getByRole("heading", { name: "Variance review" })).toBeVisible();
}

test("site engineer downloads the customer version of a closed period's report, with no money in it", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page, "site@navkar.demo");
  await openClosedPeriod(page);
  await expect(page.getByRole("button", { name: "Internal report" })).toHaveCount(0);
  const text = await reportText(page, "Customer report");
  expect(text).toContain("Whitefield Residences");
  expect(text).toContain("Customer version");
  expect(text).toContain("Activities");
  expect(text).toContain("Measured");
  expect(text).not.toMatch(/rate|amount|cost|margin|value|budget|₹/i);
  noErrors();
});

test("project manager downloads both versions; the internal one carries amounts and margin", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page);
  await openClosedPeriod(page);
  await page.screenshot({ path: "test-results/period-report-buttons.png" });
  const internal = await reportText(page, "Internal report");
  expect(internal).toContain("Internal version");
  for (const word of ["Rate", "Achieved amount", "Budget cost", "Margin"]) expect(internal).toContain(word);
  const customer = await reportText(page, "Customer report");
  expect(customer).not.toMatch(/rate|amount|cost|margin|value|budget|₹/i);
  noErrors();
});
