import { expect, type Page, test } from "@playwright/test";
import { login, oneAtATime, watchConsole } from "./helpers";

/**
 * Full home screens (domain model 19, backlog F4): the director's portfolio with approvals waiting, cash flow vs
 * budget and cost overrun risk; the project manager's overview with the target line, milestones, hindrances and
 * their own tasks; a role without money sees none of the money widgets; and the company's layout orders them.
 */
/** The page scrolls inside the app shell, so a tall window shows every widget on one screenshot. */
async function shot(page: Page, name: string) {
  const size = page.viewportSize();
  await page.setViewportSize({ width: 1440, height: 3200 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
  if (size) await page.setViewportSize(size);
}

test("director: approvals waiting, cash flow vs budget and cost overrun risk", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page, "admin@navkar.demo");
  const approvals = page.getByRole("list", { name: "Approvals waiting" });
  await expect(approvals.getByRole("listitem", { name: "Variation V-001: Granular sub-base for widened shoulders" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Cash flow vs budget" })).toBeVisible();
  await expect(page.getByText("Received to date")).toBeVisible();
  await expect(page.getByText("Paid to date")).toBeVisible();
  const risk = page.getByRole("list", { name: "Cost overrun risk" });
  await expect(risk.getByRole("listitem", { name: "SH-17 Widening, km 0 to 24" })).toContainText(/% over/);
  await expect(risk.getByRole("listitem", { name: "Whitefield Residences" })).toContainText("Within budget");
  await expect(page.getByRole("heading", { name: "Money position" })).toBeVisible();
  // My tasks leaves out approvals, which the approvals widget lists.
  await expect(page.getByRole("heading", { name: "My tasks" })).toBeVisible();
  await shot(page, "director-home");

  await approvals.getByRole("link", { name: "Review: Variation V-001: Granular sub-base for widened shoulders" }).click();
  await expect(page.getByText("Variation V-001: Granular sub-base for widened shoulders").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your decision" })).toBeVisible();
  noErrors();
});

test("project manager: target line, milestones, hindrances and my tasks on the project overview", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page, "pm@navkar.demo");
  await page.getByRole("link", { name: "SH-17 Widening, km 0 to 24", exact: true }).click();
  await expect(page.getByRole("heading", { name: "SH-17 Widening, km 0 to 24", exact: true })).toBeVisible();
  const milestones = page.getByRole("list", { name: "Milestones" });
  await expect(milestones.getByRole("listitem").first()).toBeVisible();
  await expect(milestones).toContainText(/Reached/);
  await expect(milestones).toContainText(/Projected/);
  const hindrances = page.getByRole("list", { name: "Hindrances" });
  await expect(hindrances.getByRole("listitem", { name: "Clear the utility shifting on this stretch with the electricity board" })).toContainText("Overdue");
  // My tasks on this project only: the variation waiting for the director is not the project manager's.
  await expect(page.getByRole("heading", { name: "My tasks" })).toBeVisible();
  await expect(page.getByText("Variation V-001: Granular sub-base for widened shoulders")).toHaveCount(0);
  await expect(page.getByText(/Target: each period's targets/)).toBeVisible();
  await shot(page, "project-manager-road");

  await page.getByRole("link", { name: "Portfolio", exact: true }).click();
  await page.getByRole("link", { name: "Whitefield Residences", exact: true }).click();
  await expect(page.getByRole("list", { name: "Hindrances" }).getByRole("listitem", { name: "Get the tower crane back in service after the breakdown" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Milestones" }).getByRole("listitem", { name: "Foundations complete" })).toContainText("Reached");
  await expect(page.getByRole("listitem", { name: "Approve: Variation V-002: Plaster to lift lobbies" })).toBeVisible();
  await shot(page, "project-manager-building");
  noErrors();
});

test("a role without money sees no money widgets", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page, "planner@navkar.demo");
  await expect(page.getByRole("heading", { name: "Needs attention" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Approvals waiting" })).toBeVisible();
  for (const name of ["Cash flow vs budget", "Cost overrun risk", "Money position"]) await expect(page.getByRole("heading", { name })).toHaveCount(0);
  await page.getByRole("link", { name: "Whitefield Residences", exact: true }).click();
  await expect(page.getByRole("list", { name: "Milestones" })).toBeVisible();
  await expect(page.getByText("Physical S-curve")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Cash flow" })).toHaveCount(0);
  await shot(page, "planner-building");
  noErrors();
});

test("the company's home layout orders and hides widgets", async ({ page }) => {
  await oneAtATime("tenant-settings", async () => {
    const noErrors = watchConsole(page);
    await login(page, "admin@navkar.demo");
    await page.getByRole("link", { name: "Company settings" }).click();
    await page.getByRole("link", { name: "Home screens", exact: true }).click();
    const portfolio = page.getByRole("list", { name: "Portfolio widgets" });
    await expect(portfolio.getByRole("listitem").first()).toHaveAccessibleName("Summary");
    await shot(page, "home-layout-settings");
    try {
      // Approvals first, cost overrun risk hidden. Other specs running beside this one keep the widgets they look for.
      for (let i = 0; i < 5; i++) await portfolio.getByRole("button", { name: "Move Approvals waiting up" }).click();
      await expect(portfolio.getByRole("listitem").first()).toHaveAccessibleName("Approvals waiting");
      await portfolio.getByRole("checkbox", { name: "Show Cost overrun risk" }).uncheck();
      await page.getByRole("button", { name: "Save layout" }).click();
      await expect(page.getByText("Home screen layout saved")).toBeVisible();
      await expect(page.getByText(/Set by your company/).first()).toBeVisible();

      await page.getByRole("link", { name: "Portfolio", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Approvals waiting" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Cost overrun risk" })).toHaveCount(0);
      const headings = await page.locator("main h2, main h3").allInnerTexts();
      expect(headings.indexOf("Approvals waiting")).toBeLessThan(headings.indexOf("Needs attention"));
    } finally {
      await page.getByRole("link", { name: "Company settings" }).click();
      await page.getByRole("link", { name: "Home screens", exact: true }).click();
      await page.getByRole("button", { name: "Use the default" }).click();
      await expect(page.getByText("Home screens back to the default layout")).toBeVisible();
    }
    noErrors();
  });
});
