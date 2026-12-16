/**
 * Help video 7.2, "Items behind target - reasons and recovery actions" (docs/video-series.md, section 4), from
 * walkthrough step 14, actions 5, 6, 10 and 11. The project manager of the rich sample company lists the items behind
 * target in last month's open period, and records a reason and a recovery action on one, which becomes a task for its
 * owner and is checked at the next review.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { createRichCompany, fixClockToday, PEOPLE, RICH, signInOffCamera } from "../../tools/help-videos/sample-company";

const dialog = (page: Page) => page.getByRole("dialog");
/** The painting at Floor 1, behind target in the rich sample company's open month, with no reason yet. */
const behindRow = (page: Page) =>
  page
    .getByRole("row")
    .filter({ hasText: "Internal emulsion painting" })
    .filter({ hasText: /^Floor 1\b/ })
    .filter({ has: page.getByRole("button", { name: "Record reason" }) })
    .first();

defineVideo({
  id: "7.2-behind-target-recovery",
  title: "Items behind target - reasons and recovery actions",

  async setup(page) {
    await fixClockToday(page);
    createRichCompany();
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto("/");
    await page.getByRole("link", { name: RICH.building.name }).first().click();
    await page.getByRole("link", { name: "Period reviews", exact: true }).click();
    await expect(page.getByRole("heading", { name: /^Plan, target and achieved/ })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("The Behind filter"),
    step("This video is for project managers and site engineers. You record why work fell behind, and who will recover it, by when."),
    step("Period reviews shows the open month. Behind target counts the items short of what you committed to.", async ({ page }) => {
      await point(page.getByText("Behind target", { exact: true }).first());
    }),
    step("In the table, click Behind to list only those items.", async ({ page }) => {
      await scrollTo(page.getByRole("heading", { name: /^Plan, target and achieved/ }));
      await page.getByRole("tab", { name: /^Behind \(/ }).click();
      await expect(behindRow(page)).toBeVisible();
    }),
    step(
      "Each row shows the plan, the target, what was achieved, and the variance. You can record a reason as soon as an item falls behind, while the month is still running.",
      async ({ page }) => {
        await point(page.getByRole("columnheader", { name: "Variance", exact: true }));
      },
      { poster: true },
    ),

    chapter("Record a reason"),
    step("On the painting at Floor 1, nothing was done against its target. Click Record reason.", async ({ page }) => {
      await scrollTo(behindRow(page));
      await behindRow(page).getByRole("button", { name: "Record reason" }).click();
      await expect(dialog(page).getByLabel("Reason")).toBeVisible();
    }),
    step("Choose the reason from your company's list, such as material, labour or a hindrance on site. Here it is labour.", async ({ page }) => {
      const reason = dialog(page).getByLabel("Reason");
      await reason.selectOption(await reason.locator("option", { hasText: /labour/i }).first().getAttribute("value"));
      await point(reason);
    }),

    chapter("A recovery action is a task"),
    step("Then write the recovery action: what will be done to catch up.", async ({ page }) => {
      const action = dialog(page).getByLabel("Recovery action");
      await action.click();
      await action.pressSequentially("Second painting gang on Floor 1 from Monday", { delay: 25 });
    }),
    step("Pick its owner, by default the site engineer, and the date it is due by.", async ({ page }) => {
      await point(dialog(page).getByLabel("Owner"));
      await point(dialog(page).getByLabel("Due date"));
    }),
    step("Click Save. The recovery action becomes a task for its owner, on their bell and in Tasks.", async ({ page }) => {
      await dialog(page).getByRole("button", { name: "Save" }).click();
      await expect(dialog(page)).toBeHidden();
    }),
    step("The row now shows the reason, the action, the owner, the due date, and the task's status.", async ({ page }) => {
      const row = page.getByRole("row").filter({ hasText: "Second painting gang on Floor 1" });
      await scrollTo(row);
      await point(row.getByText(/Second painting gang on Floor 1/));
    }),

    chapter("Next month's review"),
    step("The owner marks the task done when the work has caught up."),
    step("When the next month opens, its review starts with last month's recovery actions and how many are done, so nothing is dropped. Video 7.3 shows closing the month."),
  ],
});
