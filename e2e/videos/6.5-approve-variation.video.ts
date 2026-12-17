/**
 * Help video 6.5, "Approve a variation and read the revised contract value" (docs/video-series.md, section 4), from
 * walkthrough step 13, actions 9 to 12. Start: state B6 with variation V-001 of video 6.4 raised and submitted by the
 * project manager (states.ts, submitFirstVariation). The project manager submitted it and is the only one on the
 * project, so the approval goes to the director, who approves it and reads the original, current and revised values.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { buildState, FIRST_VARIATION, fixClock, submitFirstVariation } from "../../tools/help-videos/states";

/** A cell of an AG Grid, by item code and column, wherever the grid draws it (pinned or scrolling). */
async function cell(page: Page, code: string, colId: string) {
  // The BOQ names the code cell by the code; Item position's code cell holds a button that opens the allocations.
  const codeCell = page.getByRole("gridcell", { name: code, exact: true }).or(page.getByRole("button", { name: `Show allocations of ${code}`, exact: true }));
  const index = await page.locator(".ag-row").filter({ has: codeCell }).first().getAttribute("row-index");
  return page.locator(`.ag-row[row-index="${index}"] [col-id="${colId}"]`);
}

const task = (page: Page) => page.getByText(/Variation V-001/).first();

defineVideo({
  id: "6.5-approve-variation",
  title: "Approve a variation and read the revised contract value",

  async setup(page) {
    await fixClock(page);
    const id = await buildState("B6");
    await submitFirstVariation(id);
    await signInOffCamera(page, PEOPLE.director);
    await page.goto(`/projects/${id}`);
    await expect(page.getByRole("link", { name: "Variations", exact: true })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("The task"),
    step("This video is for project managers and directors. You approve a variation, an approved change to the confirmed BOQ, and read how it changes the contract value."),
    step("A submitted variation gives its approver a task. Click Tasks in the sidebar.", async ({ page }) => {
      await page.getByRole("link", { name: "Tasks", exact: true }).click();
      await expect(task(page)).toBeVisible();
    }),
    step("Here is variation V-001, from the project manager. Click it, then Review.", async ({ page }) => {
      await point(task(page));
      await task(page).click();
      await page.getByRole("link", { name: "Review", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Your decision" })).toBeVisible();
    }),

    chapter("Approve all or part"),
    step("Before you decide, read its lines. Click Open variation.", async ({ page }) => {
      await page.getByRole("link", { name: /^Open variation/ }).click();
      await expect(page.getByRole("heading", { name: "Variation V-001" })).toBeVisible();
    }),
    step(
      "Each line shows its item, the change, and its value: 150 more square metres of tile flooring, and the new skirting item.",
      async ({ page }) => {
        await point(page.getByRole("row", { name: `Quantity change ${FIRST_VARIATION.itemCode}` }).getByText(/tile flooring/i).first());
      },
      { poster: true },
    ),
    step("If the customer agreed to less, the pencil on a line records the approved change, or rejects that line alone, before you approve the rest.", async ({ page }) => {
      await point(page.getByRole("button", { name: `Approved values for ${FIRST_VARIATION.itemCode}` }));
    }),
    step("Here the customer agreed to all of it. Go back with Open approval, and click Approve.", async ({ page }) => {
      await page.getByRole("link", { name: "Open approval" }).click();
      await page.getByRole("button", { name: "Approve" }).click();
      await expect(page.getByText("Approved", { exact: true }).first()).toBeVisible();
    }),

    chapter("Original and current"),
    step("On the BOQ, the tile flooring now has its new quantity. Point at it: the original quantity is kept, and shown in the tooltip.", async ({ page }) => {
      await page.getByRole("link", { name: "BOQ", exact: true }).click();
      const quantity = await cell(page, FIRST_VARIATION.itemCode, "quantity");
      await expect(quantity).toHaveText("3,250");
      await quantity.hover();
      await expect(page.getByText(/^Original /).first()).toBeVisible();
    }),
    step("Item position shows the original quantity, the change from variations, and the current quantity side by side.", async ({ page }) => {
      await page.getByRole("link", { name: "Item position", exact: true }).click();
      const varied = await cell(page, FIRST_VARIATION.itemCode, "varied");
      await expect(varied).toHaveText("+150");
      await point(varied);
    }),

    chapter("Revised contract value"),
    step("Variations shows the contract value: the original, the approved variations, any still pending, and the revised contract value.", async ({ page }) => {
      await page.getByRole("link", { name: "Variations", exact: true }).click();
      await expect(page.getByText("Revised contract value", { exact: true })).toBeVisible();
      await point(page.getByText("Revised contract value", { exact: true }));
    }),
    step("The revised value is the original plus the approved variations. A draft or a rejected variation never counts in it."),
  ],
});
