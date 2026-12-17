/**
 * Help video 5.4, "Record a measurement in the measurement book" (docs/video-series.md, section 4), from walkthrough
 * step 11, actions 1 to 6. Recorded at phone width. On start state B7 the site engineer measures the Floor 1 slab and
 * its beams, takes off a stair opening, saves the draft and submits it for checking: measurement M-001, the same one
 * state B7m makes (states.ts, FIRST_MEASUREMENT), which the project manager checks in video 6.1.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { buildState, FIRST_MEASUREMENT, fixClock } from "../../tools/help-videos/states";

const dialog = (page: Page) => page.getByRole("dialog", { name: "Record a measurement" });
const [SLAB, BEAMS, OPENING] = FIRST_MEASUREMENT.rows;

/** Types one row's description and dimensions, as a person types them. */
async function typeRow(page: Page, n: number, row: { description: string; nos: string; length: string; breadth: string; height: string }) {
  const d = dialog(page);
  await d.getByLabel(`Row ${n} description`).click();
  await d.getByLabel(`Row ${n} description`).pressSequentially(row.description, { delay: 25 });
  for (const k of ["nos", "length", "breadth", "height"] as const) {
    await d.getByLabel(`Row ${n} ${k}`).click();
    await d.getByLabel(`Row ${n} ${k}`).pressSequentially(row[k], { delay: 60 });
  }
}

defineVideo({
  id: "5.4-record-measurement",
  title: "Record a measurement in the measurement book",
  phone: true,

  async setup(page) {
    await fixClock(page);
    const id = await buildState("B7");
    await signInOffCamera(page, PEOPLE.siteEngineer);
    await page.goto(`/projects/${id}/measurements`);
    await expect(page.getByRole("button", { name: "Record measurement" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.mouse.move(300, 600);
  },

  script: [
    chapter("Why measure"),
    step("This video is for site engineers and quantity surveyors. You measure work in the measurement book, and send it for checking."),
    step("Progress says how far the work has gone. A measurement records the exact quantity built, and your bills to the customer are made from measurements.", async ({ page }) => {
      await point(page.getByRole("heading", { name: "Measurement book", exact: true }));
    }),
    step("A measurement counts only once someone else has checked and approved it. Tap Record measurement.", async ({ page }) => {
      await page.getByRole("button", { name: "Record measurement" }).click();
      await expect(dialog(page)).toBeVisible();
    }),

    chapter("Dimension rows"),
    step("First choose the work you measured: the concrete item at Floor 1. Measured on is today.", async ({ page }) => {
      const where = dialog(page).getByLabel("Where");
      const option = where.locator("option", { hasText: / - Floor 1$/ }).filter({ hasText: new RegExp(`^${FIRST_MEASUREMENT.itemCode.replace(".", "\\.")} `) });
      await where.selectOption(await option.getAttribute("value"));
      await point(dialog(page).getByLabel("Measured on"));
    }),
    step("Each row is one piece of work. Type what it is, then the number of pieces, and its length, breadth and height in metres. Here, the slab: one piece, 10 by 8 metres, and 0.15 thick.", async ({ page }) => {
      await scrollTo(dialog(page).getByLabel("Row 1 description"));
      await typeRow(page, 1, SLAB!);
    }),
    step("The row's quantity is worked out as you type: 12 cubic metres for the slab.", async ({ page }) => {
      // The label of the row's Quantity line; its figure is at the line's right end, clear of the pointer.
      await point(dialog(page).getByRole("listitem", { name: "Row 1" }).locator("p span").first());
    }),
    step("Tap Add a row for the beams: 4 beams, each 8 metres long, 0.3 wide and 0.45 deep. A dimension left empty is not counted, and an empty Nos counts as one.", async ({ page }) => {
      await dialog(page).getByRole("button", { name: "Add a row" }).click();
      await typeRow(page, 2, BEAMS!);
    }),

    chapter("A deduction"),
    step("A deduction, such as an opening in the slab, is a row with minus 1 under Nos. Add a row for the stair opening: 2 by 1.5 metres, through the same 0.15 slab.", async ({ page }) => {
      await dialog(page).getByRole("button", { name: "Add a row" }).click();
      await typeRow(page, 3, OPENING!);
    }),
    step(
      "Its quantity shows in red, and the total takes it off: 15.87 cubic metres.",
      async ({ page }) => {
        const total = dialog(page).getByLabel("Total quantity");
        await scrollTo(total);
        // The total ends at the card's right edge, so the pointer rests just under its first figure instead.
        const footer = total.locator("..");
        const [t, f] = [(await total.boundingBox())!, (await footer.boundingBox())!];
        await footer.hover({ position: { x: t.x - f.x + 6, y: Math.min(f.height - 2, t.y - f.y + t.height + 2) } });
      },
      { poster: true },
    ),
    step("To type a total instead of dimensions, choose Quantity under Entry."),

    chapter("Save and submit for checking"),
    step("Tap Save draft. A draft can still be changed or deleted.", async ({ page }) => {
      await dialog(page).getByRole("button", { name: "Save draft" }).click();
      await expect(page.getByRole("heading", { name: "Measurement M-001" })).toBeVisible();
    }),
    step("The measurement opens as M-001, numbered in this project, with its quantity and rows.", async ({ page }) => {
      await point(page.getByRole("heading", { name: "Measurement M-001" }));
    }),
    step("When it is right, tap Submit for checking.", async ({ page }) => {
      await page.getByRole("button", { name: "Submit for checking" }).click();
      await expect(page.getByText("Waiting for a check", { exact: true })).toBeVisible();
    }),
    step("It now waits for a check. You measured it, so someone else approves it, usually the project manager, who gets it as a task.", async ({ page }) => {
      await point(page.getByText("Waiting for a check", { exact: true }));
    }),
    step("Once approved, it never changes. A mistake found later is fixed with a correction, a new measurement with a minus quantity."),
  ],
});
