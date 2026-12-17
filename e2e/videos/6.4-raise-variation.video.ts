/**
 * Help video 6.4, "Raise a variation on a confirmed BOQ" (docs/video-series.md, section 4), from walkthrough step 13,
 * actions 1 to 8. On start state B6 (the BOQ approved, so its items are confirmed) the project manager changes the
 * quantity of the tile flooring in the grid, which raises variation V-001 instead of saving, adds a new item line,
 * and submits it; the BOQ keeps the confirmed quantity with the change pending.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, scrollRight, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { buildState, fixClock } from "../../tools/help-videos/states";

/** A cell of the BOQ grid, by item code and column, wherever the grid draws it (pinned or scrolling). */
async function cell(page: Page, code: string, colId: string) {
  const index = await page.locator(".ag-row").filter({ has: page.getByRole("gridcell", { name: code, exact: true }) }).first().getAttribute("row-index");
  return page.locator(`.ag-row[row-index="${index}"] [col-id="${colId}"]`);
}

/** Scrolls the grid back to its first columns, smoothly. */
async function scrollGridLeft(page: Page) {
  const box = page.locator(".ag-grid-viewport");
  await box.evaluate((el) => el.scrollTo({ left: 0, behavior: "smooth" }));
  await expect.poll(() => box.evaluate((el) => el.scrollLeft)).toBe(0);
}

const raise = (page: Page) => page.getByRole("dialog", { name: "Raise variation" });

defineVideo({
  id: "6.4-raise-variation",
  title: "Raise a variation on a confirmed BOQ",

  async setup(page) {
    await fixClock(page);
    const id = await buildState("B6");
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto(`/projects/${id}/boq`);
    await expect(page.getByRole("gridcell", { name: "4.3", exact: true })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.mouse.move(600, 265);
  },

  script: [
    chapter("Why the BOQ is locked"),
    step("This video is for project managers and quantity surveyors. You change a confirmed BOQ item through a variation."),
    step("Once the customer approves the BOQ, its items are confirmed. Their quantities and rates are your contract, so they are never overwritten.", async ({ page }) => {
      // Status is the grid's last column.
      await scrollRight(page.locator(".ag-grid-viewport"));
      await point(await cell(page, "4.3", "status"));
    }),
    step("A change goes through a variation: an approved change to the confirmed BOQ, also called a change order. The original is always kept."),

    chapter("Raise variation"),
    step("The customer asks for tiles in the lobby too. Double-click the quantity of the tile flooring, type the new quantity, 3,250, and press Enter.", async ({ page }) => {
      await scrollGridLeft(page);
      const quantity = await cell(page, "4.3", "quantity");
      await quantity.dblclick();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type("3250", { delay: 150 });
      await page.keyboard.press("Enter");
      await expect(raise(page)).toBeVisible();
    }),
    step("Nothing is saved on the BOQ. Raise variation opens instead, with the item fixed and the effect of the change worked out.", async ({ page }) => {
      await point(raise(page).getByRole("status", { name: "Effect of this line" }));
    }),
    step("Give it a title, and choose the reason: here, Customer instruction.", async ({ page }) => {
      const header = raise(page).getByRole("region", { name: "The variation" });
      await header.getByLabel("Title").click();
      await header.getByLabel("Title").pressSequentially("Tile flooring in the entrance lobby", { delay: 30 });
      await header.getByRole("combobox", { name: "Reason" }).selectOption({ label: "Customer instruction" });
    }),
    step("Add the customer's reference, if their instruction has one. Click Raise draft.", async ({ page }) => {
      const reference = raise(page).getByRole("region", { name: "The variation" }).getByRole("textbox", { name: /^Customer reference/ });
      await reference.click();
      await reference.pressSequentially("NDPL/NR/SI-021", { delay: 50 });
      await raise(page).getByRole("button", { name: "Raise draft" }).click();
      await expect(page.getByRole("heading", { name: "Variation V-001" })).toBeVisible();
    }),

    chapter("Add lines"),
    step("Variation V-001 opens as a draft. One variation can hold several changes. Click Add line for another one from the same instruction.", async ({ page }) => {
      await page.getByRole("button", { name: "Add line" }).click();
      await expect(page.getByRole("dialog").getByLabel("Change")).toBeVisible();
    }),
    step("This one is a new item, tile skirting, 450 running metres at 180 rupees.", async ({ page }) => {
      const add = page.getByRole("dialog");
      await add.getByLabel("Change").selectOption("new_item");
      const group = add.getByLabel("Group");
      await group.selectOption(await group.locator("option", { hasText: /finishes/i }).first().getAttribute("value"));
      await add.getByLabel("Description").pressSequentially("Vitrified tile skirting, 100 mm high", { delay: 25 });
      await add.getByLabel("Unit").pressSequentially("Rmt", { delay: 60 });
      await add.getByLabel("Quantity").pressSequentially("450", { delay: 80 });
      await add.getByLabel("Rate").pressSequentially("180", { delay: 80 });
    }),
    step("Click Add line, and the new item joins the variation.", async ({ page }) => {
      await page.getByRole("dialog").getByRole("button", { name: "Add line" }).click();
      await expect(page.getByRole("row", { name: /^New item / })).toBeVisible();
    }),

    chapter("Submit"),
    step(
      "Each line shows its change, and the tiles add them up into the proposed change to the contract value.",
      async ({ page }) => {
        await point(page.getByText("Proposed change", { exact: true }).first());
      },
      { poster: true },
    ),
    step("Click Submit for approval. The dialog shows who decides.", async ({ page }) => {
      await page.getByRole("button", { name: "Submit for approval" }).click();
      await expect(page.getByRole("dialog").getByText("Who decides")).toBeVisible();
      await point(page.getByRole("dialog").getByText("Who decides"));
    }),
    step("Click Submit. Nothing changes on the contract until it is approved.", async ({ page }) => {
      await page.getByRole("dialog").getByRole("button", { name: "Submit" }).click();
      await expect(page.getByRole("status").filter({ hasText: "Waiting for approval" })).toBeVisible();
    }),

    chapter("Pending on the BOQ"),
    step("Back on the BOQ, the tile flooring keeps its confirmed quantity. Its status shows the pending change, 150 more, in amber.", async ({ page }) => {
      await page.getByRole("link", { name: "BOQ", exact: true }).click();
      await expect(page.getByRole("gridcell", { name: "4.3", exact: true })).toBeVisible();
      await scrollRight(page.locator(".ag-grid-viewport"));
      const status = await cell(page, "4.3", "status");
      await expect(status).toContainText("+150");
      await point(status);
    }),
    step("Variations in the project menu lists every variation, with the original, pending and revised contract values. Video 6.5 shows the approval.", async ({ page }) => {
      await page.getByRole("link", { name: "Variations", exact: true }).click();
      await expect(page.getByText("Pending", { exact: true }).first()).toBeVisible();
      await point(page.getByText("Pending", { exact: true }).first());
    }),
  ],
});
