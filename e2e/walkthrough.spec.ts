import { expect, type Page, test } from "@playwright/test";
import { login, watchConsole } from "./helpers";

/**
 * Day 5 acceptance: a read-only walkthrough from login to period review on both demo projects, for each role,
 * with no browser console errors. Read-only, so it is safe on the demo database.
 */
const DEMO = [
  { name: "Whitefield Residences", spatial: "Floors by tower" },
  { name: "SH-17 Widening, km 0 to 24", spatial: "Map" },
];

async function walkProject(page: Page, name: string, spatial: string) {
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: spatial, exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Period: / })).toBeVisible();
  await expect(page.getByText("Physical S-curve")).toBeVisible();

  for (const [link, heading] of [
    ["Locations", "Locations"],
    ["BOQ", "BOQ"],
    ["Schedule", "Schedule"],
    ["Progress", "Progress"],
    ["AI observations", "AI observations"],
    ["Item position", "Item position"],
  ] as const) {
    await page.getByRole("link", { name: link, exact: true }).click();
    await expect(page.getByRole("heading", { name: heading, exact: true, level: 1 })).toBeVisible();
  }

  // Period review: the open period with live figures, then the closed and reviewed one.
  await page.getByRole("link", { name: "Period reviews" }).click();
  await expect(page.getByRole("heading", { name: "Period review", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Plan, target and achieved$|^Variance review$/ })).toBeVisible();
  const period = page.getByLabel("Period", { exact: true });
  const closed = period.locator("option", { hasText: "Closed" }).first();
  await period.selectOption((await closed.getAttribute("value"))!);
  await expect(page.getByRole("heading", { name: "Variance review" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: /Hindrance|Material|Labour|Design|Customer/ }).first()).toBeVisible();

  await page.getByRole("link", { name: "Portfolio", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Portfolio", exact: true })).toBeVisible();
}

for (const email of ["admin@navkar.demo", "pm@navkar.demo", "site@navkar.demo"]) {
  test(`walkthrough as ${email}: home, both demo projects, period review`, async ({ page }) => {
    test.setTimeout(120_000);
    const noErrors = watchConsole(page);
    await login(page, email);
    await expect(page.getByRole("heading", { name: "Needs attention" })).toBeVisible();
    if (email.startsWith("admin")) await expect(page.getByRole("heading", { name: "Money position" })).toBeVisible();
    else await expect(page.getByRole("heading", { name: "My tasks" })).toBeVisible();
    for (const p of DEMO) await walkProject(page, p.name, p.spatial);
    noErrors();
  });
}
