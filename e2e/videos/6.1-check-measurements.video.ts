/**
 * Help video 6.1, "Check measurements and read Item position" (docs/video-series.md, section 4), from walkthrough step
 * 11, actions 7 to 10, and step 13, action 12. On start state B7m (measurement M-001 of video 5.4 waiting for a check)
 * the project manager finds the check in Tasks, reads the measurement, approves it, and reads the item's line in Item
 * position, where the approved quantity now shows as measured.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { buildState, FIRST_MEASUREMENT, fixClock } from "../../tools/help-videos/states";

/** A cell of Item position's grid: the row of an item code, wherever the grid draws it (pinned or scrolling). */
async function cell(page: Page, code: string, colId: string) {
  const row = page.locator(".ag-row").filter({ has: page.getByRole("button", { name: `Show allocations of ${code}`, exact: true }) });
  const index = await row.first().getAttribute("row-index");
  return page.locator(`.ag-row[row-index="${index}"] [col-id="${colId}"]`);
}

/**
 * AG Grid draws only the columns in view: scrolls the grid sideways, smoothly and a step at a time as a person would,
 * until the column's header is fully in view.
 */
async function revealColumn(page: Page, colId: string) {
  const header = page.locator(`.ag-header-cell[col-id="${colId}"]`);
  const scroller = page.locator(".ag-body-horizontal-scroll-viewport");
  const inView = async () =>
    (await header.count()) > 0 &&
    (await header.evaluate((h) => {
      const r = h.getBoundingClientRect();
      const v = h.closest(".ag-root")!.getBoundingClientRect();
      return r.left >= v.left && r.right <= v.right;
    }));
  for (let i = 0; i < 12 && !(await inView()); i++) {
    await scroller.evaluate((el) => el.scrollBy({ left: 280, behavior: "smooth" }));
    let last = Number.NaN;
    await expect
      .poll(
        async () => {
          const left = await scroller.evaluate((el) => el.scrollLeft);
          const still = left === last;
          last = left;
          return still;
        },
        { intervals: [120] },
      )
      .toBe(true);
  }
  await expect.poll(inView).toBe(true);
}

const task = (page: Page) => page.getByText(/Measurement M-001/).first();

defineVideo({
  id: "6.1-check-measurements",
  title: "Check measurements and read Item position",

  async setup(page) {
    await fixClock(page);
    const id = await buildState("B7m");
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto(`/projects/${id}`);
    await expect(page.getByRole("link", { name: "Item position", exact: true })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Your tasks"),
    step("This video is for project managers and quantity surveyors. You check a measurement from site, and read where each item stands."),
    step("When a site engineer submits a measurement, you get a task to check it. Click Tasks in the sidebar.", async ({ page }) => {
      await page.getByRole("link", { name: "Tasks", exact: true }).click();
      await expect(task(page)).toBeVisible();
    }),
    step("Here is the check of measurement M-001, from the site engineer. Click it.", async ({ page }) => {
      await point(task(page));
      await task(page).click();
      await expect(page.getByRole("link", { name: "Review", exact: true })).toBeVisible();
    }),
    step("This task closes with your decision. Click Review.", async ({ page }) => {
      await page.getByRole("link", { name: "Review", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Your decision" })).toBeVisible();
    }),

    chapter("Approve the measurement"),
    step("The approval shows who submitted it, and when. Before you decide, click Open measurement to check it.", async ({ page }) => {
      await point(page.getByText("Submitted by", { exact: true }));
      await page.getByRole("link", { name: /^Open measurement/ }).click();
      await expect(page.getByRole("heading", { name: "Measurement M-001" })).toBeVisible();
    }),
    step(
      "Its rows show each piece with its dimensions, and the stair opening taken off. The total is 15.87 cubic metres.",
      async ({ page }) => {
        await scrollTo(page.getByRole("heading", { name: "Rows", exact: true }));
        await point(page.getByText(FIRST_MEASUREMENT.rows[2]!.description, { exact: true }));
      },
      { poster: true },
    ),
    step("It matches the work on site. Go back with Open approval.", async ({ page }) => {
      await page.getByRole("link", { name: "Open approval" }).click();
      await expect(page.getByRole("button", { name: "Approve" })).toBeVisible();
    }),
    step("Click Approve. The measurement now counts as measured, and can be billed.", async ({ page }) => {
      await page.getByRole("button", { name: "Approve" }).click();
      await expect(page.getByText("Approved", { exact: true }).first()).toBeVisible();
    }),
    step("Nobody approves their own work: the site engineer who measured could not approve it. An approved measurement never changes."),

    chapter("Item position columns"),
    step("Item position shows each item's scope, work and billing side by side. Click it in the project menu.", async ({ page }) => {
      await page.getByRole("link", { name: "Item position", exact: true }).click();
      await expect(page.locator('.ag-header-cell[col-id="measured"]')).toBeAttached();
    }),
    step("Scope is the quantity in the contract: the original, the changes from variations, and the current quantity.", async ({ page }) => {
      await point(page.locator(".ag-header-group-cell").filter({ hasText: "Scope" }));
    }),
    step("Work is what the plan expects by today, what the site reported, what the camera A I estimates, and what is measured.", async ({ page }) => {
      await point(page.locator(".ag-header-group-cell").filter({ hasText: "Work" }));
    }),
    step("On the concrete item, Measured now shows the 15.87 cubic metres you approved.", async ({ page }) => {
      await revealColumn(page, "measured");
      const measured = await cell(page, FIRST_MEASUREMENT.itemCode, "measured");
      await expect(measured).toHaveText("15.87");
      await point(measured);
    }),
    step("Billing shows what was claimed from the customer, and what they certified. It fills in when you send a running bill.", async ({ page }) => {
      await revealColumn(page, "certified");
      await point(page.locator(".ag-header-group-cell").filter({ hasText: "Billing" }));
    }),
    step("Normally certified is no more than measured, and measured no more than reported. A figure that breaks that order is marked for a check."),
  ],
});
