/**
 * Help video 6.2, "Make a running bill from approved measurements" (docs/video-series.md, section 4), from walkthrough
 * step 12, actions 1 to 5. On start state B8 (M-001 approved, payment terms with 5 percent retention) the project
 * manager reads the terms, makes running bill 1, claims less than measured for a reason a contractor has, and submits
 * it for approval inside the company.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { buildState, fixClock } from "../../tools/help-videos/states";

const line = (page: Page) => page.getByRole("row", { name: /^2\.2 at / });
const tile = (page: Page, label: string) => page.getByText(label, { exact: true }).first();

defineVideo({
  id: "6.2-make-running-bill",
  title: "Make a running bill from approved measurements",

  async setup(page) {
    await fixClock(page);
    const id = await buildState("B8");
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto(`/projects/${id}`);
    await expect(page.getByRole("link", { name: "Running bills", exact: true })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Payment terms and retention"),
    step("This video is for project managers and quantity surveyors. You make a running bill, the cumulative bill to your customer, also called an RA bill."),
    step("Click Running bills in the project menu.", async ({ page }) => {
      await page.getByRole("link", { name: "Running bills", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Running bills", exact: true })).toBeVisible();
    }),
    step("The tiles follow the money: claimed, certified, received, still due from the customer, and the retention held.", async ({ page }) => {
      await point(tile(page, "Claimed to date"));
    }),
    step("Payment terms come from your contract. Retention is the share of each bill the customer holds back until later. Here it is 5 percent.", async ({ page }) => {
      await point(page.getByText(/5% retention/).first());
    }),
    step("The terms are copied to each bill when it is made, so changing them later never rewrites a bill already made.", async ({ page }) => {
      await point(page.getByRole("button", { name: "Edit terms" }));
    }),

    chapter("New bill"),
    step("Click New bill.", async ({ page }) => {
      await page.getByRole("button", { name: "New bill" }).click();
      await expect(page.getByRole("dialog", { name: "New running bill" })).toBeVisible();
    }),
    step("The bill claims every approved measurement up to the date you choose. Leave both dates at today, and click Make the bill.", async ({ page }) => {
      await point(page.getByRole("dialog").getByLabel("Measured up to"));
      await page.getByRole("button", { name: "Make the bill" }).click();
      await expect(page.getByRole("heading", { name: /^Running bill 1/ })).toBeVisible();
    }),

    chapter("Up to previous, this bill, up to date"),
    step("Running bill 1 opens as a draft, which you can still change.", async ({ page }) => {
      await point(tile(page, "Status"));
    }),
    step("Each line is an item at a location. Measured is the approved measurement. Claimed is what you claim up to date.", async ({ page }) => {
      await scrollTo(line(page));
      await point(page.getByRole("columnheader", { name: "Measured" }));
    }),
    step(
      "Bills are cumulative. Up to previous is what earlier bills claimed, and This bill is the difference. So a correction on an earlier bill flows through by itself.",
      async ({ page }) => {
        await point(page.getByRole("columnheader", { name: "Up to previous" }));
      },
      { poster: true },
    ),

    chapter("Adjust a claim"),
    step("Say you agreed with the customer's engineer to claim 15 cubic metres now. Change Claimed to 15.", async ({ page }) => {
      const claimed = line(page).getByLabel(/^Claimed /);
      await claimed.click();
      await claimed.fill("");
      await claimed.pressSequentially("15", { delay: 150 });
    }),
    step("The rest is claimed on the next bill. Click Save claims.", async ({ page }) => {
      await page.getByRole("button", { name: "Save claims" }).click();
      await expect(page.getByRole("button", { name: "Save claims" })).toBeDisabled();
    }),
    step("The tiles show this bill's amount, the retention deducted from it, and the net payable.", async ({ page }) => {
      await scrollTo(tile(page, "Net payable"));
      await point(tile(page, "Net payable"));
    }),

    chapter("Submit"),
    step("Click Submit for approval. The bill is approved inside your company before it goes to the customer.", async ({ page }) => {
      await page.getByRole("button", { name: "Submit for approval" }).click();
      await expect(page.getByRole("status").getByText("Waiting for approval", { exact: true })).toBeVisible();
    }),
    step("You submitted it, so someone else decides it, here the director. Video 6.3 shows the approval, the certification and the receipt.", async ({ page }) => {
      await point(page.getByRole("status").getByText("Waiting for approval", { exact: true }));
    }),
  ],
});
