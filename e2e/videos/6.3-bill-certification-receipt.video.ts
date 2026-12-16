/**
 * Help video 6.3, "Bill approval, certification and receipt" (docs/video-series.md, section 4), from walkthrough step
 * 12, actions 6 to 10. On start state B9 (running bill 1 submitted by the project manager) the director approves the
 * bill, which sends it to the customer, records the customer's certificate with one line certified short and its
 * reason, and records the money received.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { buildState, fixClock } from "../../tools/help-videos/states";

const line = (page: Page) => page.getByRole("row", { name: /^2\.2 at / });
const tile = (page: Page, label: string) => page.getByText(label, { exact: true }).first();

defineVideo({
  id: "6.3-bill-certification-receipt",
  title: "Bill approval, certification and receipt",

  async setup(page) {
    await fixClock(page);
    const id = await buildState("B9");
    await signInOffCamera(page, PEOPLE.director);
    await page.goto(`/projects/${id}/bills`);
    await expect(page.getByRole("link", { name: /^Running bill 1/ })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Approve before it goes out"),
    step("This video is for project managers, quantity surveyors and directors. A running bill is approved, sent to the customer, certified, and paid."),
    step("Running bill 1 was submitted by the project manager. Open it.", async ({ page }) => {
      await page.getByRole("link", { name: /^Running bill 1/ }).click();
      await expect(page.getByRole("status").getByText("Waiting for approval", { exact: true })).toBeVisible();
    }),
    step("It waits for your approval before it goes to the customer. Click Open approval.", async ({ page }) => {
      await page.getByRole("link", { name: "Open approval" }).click();
      await expect(page.getByRole("button", { name: "Approve" })).toBeVisible();
    }),
    step("Check the amount, then click Approve.", async ({ page }) => {
      await point(page.getByText("Amount", { exact: true }));
      await page.getByRole("button", { name: "Approve" }).click();
      await expect(page.getByText("Approved", { exact: true }).first()).toBeVisible();
    }),
    step("Once approved, the bill counts as sent to the customer. Click Open running bill.", async ({ page }) => {
      await page.getByRole("link", { name: /^Open running bill/ }).click();
      await expect(page.getByRole("button", { name: "Record certification" })).toBeVisible();
      await point(tile(page, "Status"));
    }),

    chapter("Record the certification"),
    step("The customer's engineer checks the bill and certifies what they accept for payment, which can be less than you claimed.", async ({ page }) => {
      await point(page.getByRole("button", { name: "Record certification" }));
    }),
    step("When the certificate arrives, click Record certification, and type its reference.", async ({ page }) => {
      await page.getByRole("button", { name: "Record certification" }).click();
      const reference = page.getByLabel("Certificate reference");
      await reference.click();
      await reference.pressSequentially("NDPL/NR/RA-01", { delay: 60 });
    }),

    chapter("Certified less, with a reason"),
    step("The customer certified 15 cubic metres of the 15.87 claimed. Change Certified to 15.", async ({ page }) => {
      const certified = line(page).getByLabel(/^Certified /);
      await scrollTo(line(page));
      await certified.click();
      await certified.fill("");
      await certified.pressSequentially("15", { delay: 150 });
      await expect(line(page).getByLabel(/^Reason /)).toBeVisible();
    }),
    step(
      "The line turns amber, and asks why less was certified. Choose the reason the customer gave: not jointly measured.",
      async ({ page }) => {
        const reason = line(page).getByLabel(/^Reason /);
        const option = reason.locator("option", { hasText: /jointly/i });
        await reason.selectOption(await option.getAttribute("value"));
        await point(reason);
      },
      { poster: true },
    ),
    step("Click Save certification. The bill is now certified, and its due date is set from the credit days.", async ({ page }) => {
      await page.getByRole("button", { name: "Save certification" }).click();
      await expect(page.getByRole("button", { name: "Record receipt" })).toBeVisible();
    }),
    step("Short by keeps the quantity not certified and its reason. That quantity is claimed again on the next bill.", async ({ page }) => {
      await scrollTo(line(page));
      await point(page.getByRole("columnheader", { name: "Short by" }));
    }),

    chapter("Record the receipt"),
    step("When the money comes in, click Record receipt.", async ({ page }) => {
      await page.getByRole("button", { name: "Record receipt" }).click();
      await expect(page.getByRole("dialog", { name: /^Receipt for / })).toBeVisible();
    }),
    step("Amount received is filled with what is due, after retention. Type the payment's reference.", async ({ page }) => {
      const dialog = page.getByRole("dialog", { name: /^Receipt for / });
      await point(dialog.getByLabel("Amount received"));
      await dialog.getByLabel("Reference").click();
      await dialog.getByLabel("Reference").pressSequentially("NEFT 448812", { delay: 60 });
    }),
    step("Click Record receipt.", async ({ page }) => {
      const dialog = page.getByRole("dialog", { name: /^Receipt for / });
      await dialog.getByRole("button", { name: "Record receipt" }).click();
      await expect(dialog).toBeHidden();
    }),

    chapter("The bills list"),
    step("Back on Running bills, the bill shows what was claimed, certified and received.", async ({ page }) => {
      await page.getByRole("link", { name: "Running bills", exact: true }).click();
      // The bill's row in Bills; the Receipts card below links it too.
      const bill = page.getByRole("link", { name: /^Running bill 1/ }).first();
      await expect(bill).toBeVisible();
      await point(bill);
    }),
    step("The tiles now count the money received, and the retention the customer holds until the work is complete.", async ({ page }) => {
      await point(tile(page, "Retention held"));
    }),
  ],
});
