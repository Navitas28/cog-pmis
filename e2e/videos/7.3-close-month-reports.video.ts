/**
 * Help video 7.3, "Close the month and download the reports" (docs/video-series.md, section 4), from walkthrough step
 * 14, actions 7 to 10. The project manager of the rich sample company closes last month, which freezes its figures,
 * downloads the customer and internal reports, and opens this month, whose review starts with last month's recovery
 * actions. The late update of the guide is told in one line, not shown.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { createRichCompany, fixClockToday, PEOPLE, RICH, signInOffCamera } from "../../tools/help-videos/sample-company";

const download = async (page: Page, button: string) => {
  const file = page.waitForEvent("download");
  await page.getByRole("button", { name: button }).click();
  await file;
};

defineVideo({
  id: "7.3-close-month-reports",
  title: "Close the month and download the reports",

  async setup(page) {
    await fixClockToday(page);
    createRichCompany();
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto("/");
    await page.getByRole("link", { name: RICH.building.name }).first().click();
    await page.getByRole("link", { name: "Period reviews", exact: true }).click();
    await expect(page.getByRole("button", { name: /^Close / })).toBeEnabled();
    await page.waitForLoadState("networkidle");
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Close and freeze"),
    step("This video is for project managers and directors. You close the month, and share its report with your customer and your team."),
    step("A month can be closed once it has ended, so its figures hold all its work. Last month has ended. Click Close, with its name.", async ({ page }) => {
      await page.getByRole("button", { name: /^Close / }).click();
      await expect(page.getByRole("button", { name: "Close and freeze" })).toBeVisible();
    }),
    step("The dialog says what is frozen: the plan, target, achieved, measured and A I figures of every item at every place. Click Close and freeze.", async ({ page }) => {
      await point(page.getByRole("dialog").getByText(/are frozen per/));
      await page.getByRole("button", { name: "Close and freeze" }).click();
      await expect(page.getByRole("heading", { name: "Variance review" })).toBeVisible();
    }),
    step(
      "The table becomes the Variance review, frozen at close. It lists the items behind target, which need a reason and a recovery action.",
      async ({ page }) => {
        await scrollTo(page.getByRole("heading", { name: "Variance review" }));
        await point(page.getByRole("heading", { name: "Variance review" }));
      },
      { poster: true },
    ),

    chapter("The customer report"),
    step("Above it, Period report gives the month's report as a P D F, from the frozen figures.", async ({ page }) => {
      await scrollTo(page.getByRole("heading", { name: "Period report" }));
      await point(page.getByRole("button", { name: "Customer report" }));
    }),
    step("Click Customer report. It has quantities, dates and percentages, but no rates or amounts, because it goes outside your company.", async ({ page }) => {
      await download(page, "Customer report");
    }),

    chapter("The internal report"),
    step("Click Internal report for your own team. It adds rates, amounts, budget cost and margin.", async ({ page }) => {
      await download(page, "Internal report");
    }),
    step("People whose role does not see money get only the customer report."),

    chapter("Late updates"),
    step("Work recorded later, with a date in the closed month, never changes its figures. Download its reports again, and they are the same."),
    step("Now open this month. Click Open, with this month's name.", async ({ page }) => {
      await page.getByRole("button", { name: /^Open / }).click();
      await expect(page.getByRole("heading", { name: /^Plan, target and achieved/ })).toBeVisible();
    }),
    step("Its review starts with the recovery actions from last month, and how many are done, so you check them first.", async ({ page }) => {
      const carried = page.getByText(/Recovery actions from the last review/i).first();
      await scrollTo(carried);
      await point(carried);
    }),
  ],
});
