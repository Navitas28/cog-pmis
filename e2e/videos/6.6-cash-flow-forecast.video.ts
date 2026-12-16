/**
 * Help video 6.6, "Cash flow and the cash forecast" (docs/video-series.md, section 4), from the demo script, section
 * 5a. The director of the rich sample company reads the building project's cash flow on its Overview, what is still
 * expected, and the forecast lines behind it, then raises the credit days in the payment terms and sees the bills not
 * made yet move later.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { createRichCompany, fixClockToday, PEOPLE, RICH, signInOffCamera } from "../../tools/help-videos/sample-company";

const card = (page: Page, title: string) => page.getByText(title, { exact: true }).first();

defineVideo({
  id: "6.6-cash-flow-forecast",
  title: "Cash flow and the cash forecast",

  async setup(page) {
    await fixClockToday(page);
    createRichCompany();
    await signInOffCamera(page, PEOPLE.director);
    await page.goto("/");
    await page.getByRole("link", { name: RICH.building.name }).first().click();
    await expect(page.getByText(/^Still expected from/)).toBeAttached();
    await page.waitForLoadState("networkidle");
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Cash flow on the Overview"),
    step("This video is for directors and project managers. You read when money is expected to come in, line by line, and what moves it."),
    step("On the project's Overview, scroll down to Cash flow.", async ({ page }) => {
      await scrollTo(page.getByText(/^Still expected from/));
      await point(card(page, "Cash flow"));
    }),
    step(
      "The bars are the money in each month: planned by the baseline, and actually received. The lines add them up over time, and the dashed line is the forecast.",
      undefined,
      { poster: true },
    ),

    chapter("Still expected"),
    step("Still expected splits the money to come by how firm it is: certified by the customer, billed, measured but not billed, and only planned.", async ({ page }) => {
      await point(page.getByText(/^Still expected from/));
    }),
    step("Certified money is the surest. Planned money still needs the work to be done, measured and billed."),

    chapter("The forecast lines"),
    step("Click Cash forecast lines to see every expected payment.", async ({ page }) => {
      await page.getByRole("link", { name: /Cash forecast lines/ }).click();
      await expect(page.getByRole("table", { name: "Forecast lines" })).toBeVisible();
    }),
    step("The tiles total the forecast by basis. What the forecast applies lists the payment terms it uses.", async ({ page }) => {
      await point(card(page, "What the forecast applies"));
    }),
    step("Each line has its expected date, its basis, and the bill or work it comes from, with retention and advance recovery taken off.", async ({ page }) => {
      await scrollTo(page.getByRole("table", { name: "Forecast lines" }));
      await point(page.getByRole("columnheader", { name: "Expected" }));
    }),
    step("A certified bill is expected on its due date. Work not billed yet is billed at the end of its month, then certified and paid after the days in your terms."),

    chapter("Payment terms move dates"),
    step("So the dates follow your payment terms. Scroll up and click Edit the payment terms.", async ({ page }) => {
      await scrollTo(card(page, "What the forecast applies"));
      await page.getByRole("link", { name: "Edit the payment terms" }).click();
      await expect(page.getByRole("button", { name: "Edit terms" })).toBeVisible();
    }),
    step("On Running bills, click Edit terms. Credit days run from certification to payment. Raise them to 45.", async ({ page }) => {
      await page.getByRole("button", { name: "Edit terms" }).click();
      const credit = page.getByRole("dialog").getByLabel("Credit days");
      await credit.click();
      await credit.fill("");
      await credit.pressSequentially("45", { delay: 150 });
    }),
    step("Click Save terms. Bills already made keep the terms they were made with.", async ({ page }) => {
      await page.getByRole("dialog").getByRole("button", { name: "Save terms" }).click();
      await expect(page.getByRole("dialog")).toBeHidden();
    }),
    step("Back on Cash forecast, the bills not made yet are now expected later, by the days you added.", async ({ page }) => {
      await page.getByRole("link", { name: "Cash forecast", exact: true }).click();
      await expect(page.getByRole("table", { name: "Forecast lines" })).toBeVisible();
      await point(page.getByText(/45 credit days/).first());
    }),
  ],
});
