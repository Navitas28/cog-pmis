/**
 * Help video 3.4, "Categories - how each item's progress is reported" (docs/video-series.md, section 4), from
 * walkthrough step 06b (docs/guides/walkthrough/06b-categories-and-stages.md), actions 1 to 4. Customer-worded
 * narration; the guide stays tester-worded. Starts from B2 and ends on B2c (tools/help-videos/states.ts). The guide's
 * look into the progress drawer (action 5) needs work placed on floors, which comes in video 3.5, so the stages are
 * shown on Company settings, Progress stages instead.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { buildState, fixClock } from "../../tools/help-videos/states";

/** BOQ item ids by code, read off camera: the grid's rows are found by id. */
const ids = new Map<string, string>();
const cell = (page: Page, code: string, column = "category") => page.locator(`.ag-row[row-id="${ids.get(code)}"] [col-id="${column}"]`);

/** Double-click starts editing; the list of categories opens from the cell's drop-down. */
async function setCategory(page: Page, code: string, category: string) {
  await cell(page, code).dblclick();
  await cell(page, code).getByRole("combobox", { name: "Category" }).click();
  await page.getByRole("option", { name: category, exact: true }).click();
  await expect(cell(page, code)).toHaveText(category);
}

/** Moves the pointer off the list and onto the item's code, where no tooltip opens. */
const rest = (page: Page, code: string) => point(cell(page, code, "code"));

defineVideo({
  id: "3.4-categories",
  title: "Categories",

  async setup(page) {
    await fixClock(page);
    const id = await buildState("B2");
    await signInOffCamera(page, PEOPLE.projectManager);
    const items = (await (await page.request.get(`/api/v1/projects/${id}/boq`)).json()) as { id: string; code: string }[];
    for (const i of items) ids.set(i.code, i.id);
    await page.goto(`/projects/${id}/boq`);
    await expect(cell(page, "2.2")).toBeVisible();
    // On a tile, where no tooltip opens.
    await page.mouse.move(1000, 230);
  },

  script: [
    chapter("Why categories matter"),
    step("On a building site, work is reported in steps. A slab is shuttered, reinforced, cast, and then de-shuttered."),
    step("A category is the kind of work, such as Structure or Finishes. It decides the steps, called stages, that your site reports progress by.", async ({ page }) => {
      await point(page.getByRole("columnheader", { name: "Category" }));
    }),
    step("Each stage counts for a share of the item, so a half-built slab shows as part done, not as nothing."),

    chapter("Set a category"),
    step("Your BOQ has a Category column. Double-click the cell of the RCC item, and choose Structure.", async ({ page }) => {
      await setCategory(page, "2.2", "Structure");
      await rest(page, "2.2");
    }),
    step("The reinforcement steel is Structure too. Each cell keeps your choice as soon as you pick it.", async ({ page }) => {
      await setCategory(page, "2.3", "Structure");
      await rest(page, "2.3");
    }),
    step("The block walls and the block partitions are Masonry. Their progress is reported as blockwork, then plaster.", async ({ page }) => {
      await setCategory(page, "3.1", "Masonry");
      await setCategory(page, "3.2", "Masonry");
    }),
    step(
      "The internal plaster and the painting are Finishes. Set each one the same way: double-click the cell, then choose.",
      async ({ page }) => {
        await setCategory(page, "4.1", "Finishes");
        await setCategory(page, "4.2", "Finishes");
      },
    ),
    step(
      "So is the tile flooring, the last work on each floor.",
      async ({ page }) => {
        await setCategory(page, "4.3", "Finishes");
        await rest(page, "4.3");
      },
      { poster: true },
    ),
    step("Leave earthwork and the PCC without a category. Their progress is reported as Started and Completed, which is enough for them.", async ({ page }) => {
      // The cell is empty: the pointer rests on it, and its tooltip says what that means.
      await cell(page, "2.1").hover();
      await expect(page.getByText("No category: progress uses Started / Completed")).toBeVisible();
    }),

    chapter("The stages you will see"),
    step("To see the stages of each category, click Company settings, then Progress stages.", async ({ page }) => {
      await page.getByRole("link", { name: "Company settings" }).click();
      await page.getByRole("link", { name: "Progress stages" }).click();
      await expect(page.getByRole("row", { name: "Structure" })).toBeVisible();
    }),
    step("Structure work has four stages: shuttering, reinforcement, slab cast and de-shuttering.", async ({ page }) => {
      await point(page.getByRole("row", { name: "Structure" }).getByRole("rowheader"));
    }),
    step("Each stage counts for its weight: 20, 30, 40 and 10 percent. When the slab is cast, the item is 90 percent done.", async ({ page }) => {
      await point(page.getByRole("listitem", { name: "Slab cast 40%" }));
    }),
    step("Masonry and Finishes have two stages each, with weights of their own.", async ({ page }) => {
      await point(page.getByRole("row", { name: "Masonry" }).getByRole("rowheader"));
      await point(page.getByRole("row", { name: "Finishes" }).getByRole("rowheader"));
    }),
    step("An item without a category uses the last row, None: Started and Completed.", async ({ page }) => {
      await point(page.getByRole("row", { name: "None" }).first().getByRole("rowheader"));
    }),

    chapter("Where the lists live"),
    step("These lists come with the product, and are the same for every company.", async ({ page }) => {
      const note = page.getByText(/^These lists come with the product/);
      await scrollTo(note);
      await point(note);
    }),
    step("You can also set categories in your Excel file, in a Category column, when you import the BOQ."),
    step("And you can change a category later, even after the BOQ is approved. Progress already reported stays as it was."),
  ],
});
