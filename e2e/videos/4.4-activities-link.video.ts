/**
 * Help video 4.4, "Assign the work and watch activities link themselves" (docs/video-series.md, section 4), from
 * walkthrough step 21 (docs/guides/walkthrough/21-allocation-links-pending-work.md), actions 1 to 6. Customer-worded
 * narration; the guide stays tester-worded. Starts on M2 (tools/help-videos/states-import.ts): the project of video 4.1
 * with the contract BOQ of video 4.3, so every item has its quantity; the guide's "Add a quantity first" is said, not
 * shown. The columns are spread over every floor (8 activities link), the excavation over the towers (2 more).
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { fixClock } from "../../tools/help-videos/states";
import { buildImportState } from "../../tools/help-videos/states-import";

/** BOQ items by code, read off camera: the grid's rows are found by id. */
const items = new Map<string, string>();
const cell = (page: Page, code: string, column: string) => page.locator(`.ag-row[row-id="${items.get(code)!}"] [col-id="${column}"]`);
const drawer = (page: Page) => page.getByRole("dialog");
const pending = (page: Page) => page.getByRole("region", { name: "Missing data" }).getByRole("listitem").filter({ hasText: /activities name work that has no allocation yet/ });

/** Opens an item's drawer from its bar, and spreads its quantity over every `every` under `under`. */
async function spread(page: Page, code: string, under: string, every: string) {
  await cell(page, code, "assigned").getByRole("button").click();
  await expect(drawer(page).getByText("Assign the quantity to locations")).toBeVisible();
  const parent = drawer(page).getByLabel("Under");
  await parent.hover();
  await parent.selectOption({ label: under });
  const type = drawer(page).getByLabel("Spread over every");
  await type.hover();
  await type.selectOption({ label: every });
}

defineVideo({
  id: "4.4-activities-link",
  title: "Assign the work and watch activities link themselves",

  async setup(page) {
    await fixClock(page);
    const { projectId } = await buildImportState("M2");
    await signInOffCamera(page, PEOPLE.projectManager);
    const rows = (await (await page.request.get(`/api/v1/projects/${projectId}/boq`)).json()) as { id: string; code: string }[];
    for (const r of rows) items.set(r.code, r.id);
    await page.goto(`/projects/${projectId}/schedule`);
    await expect(pending(page)).toBeVisible();
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Activities waiting for work"),
    step("Your schedule came from MS Project. Each activity names the BOQ item and the place it works on, such as the columns at the first floor of Tower A."),
    step("But no quantity is placed at the floors yet. So the banner reads: 42 activities name work that has no allocation yet.", async ({ page }) => {
      await point(pending(page));
    }),
    step("An allocation is part of an item's quantity placed at a location. The activities wait for it, and link themselves as soon as it exists.", async ({ page }) => {
      await point(page.getByRole("link", { name: "Allocate the work" }));
    }),

    chapter("Spread over the floors"),
    step("Open the BOQ. Start with the RCC columns. Click its bar in the Assigned to locations column.", async ({ page }) => {
      await page.getByRole("link", { name: "BOQ", exact: true }).click();
      await expect(cell(page, "2.3", "assigned")).toBeVisible();
      await spread(page, "2.3", "Building", "Floor");
    }),
    step("An item needs a quantity first. This one has the contract's, from video 4.3. Under, choose Building. Spread over every, choose Floor.", async ({ page }) => {
      await point(drawer(page).getByLabel("Spread over every"));
    }),
    step(
      "Click Spread. The quantity is split over the 8 floors of both towers.",
      async ({ page }) => {
        await drawer(page).getByRole("button", { name: /^Spread \d/ }).click();
        await expect(drawer(page).getByText("Fully assigned")).toBeVisible();
        await point(drawer(page).getByText("Current assignments"));
      },
      { poster: true },
    ),

    chapter("Spread over the towers"),
    step("The excavation is planned tower by tower, not floor by floor. Close the drawer, and open the excavation item.", async ({ page }) => {
      await drawer(page).getByRole("button", { name: "Close" }).click();
      await spread(page, "1.1", "Building", "Tower");
    }),
    step("Under, choose Building again, but this time spread over every Tower. Click Spread.", async ({ page }) => {
      await drawer(page).getByRole("button", { name: /^Spread \d/ }).click();
      await expect(drawer(page).getByText("Fully assigned")).toBeVisible();
      await drawer(page).getByRole("button", { name: "Close" }).click();
    }),

    chapter("Back on the schedule"),
    step("Open Schedule. The banner now reads 32 activities: the 10 that named this work have linked themselves.", async ({ page }) => {
      await page.getByRole("link", { name: "Schedule", exact: true }).click();
      await expect(pending(page)).toHaveText(/^32 activities name work/);
      await point(pending(page));
    }),
    step("The tiles count the activities linked to BOQ work. Nothing in the schedule was changed: only the links were added.", async ({ page }) => {
      await point(page.getByText(/linked to BOQ work/));
    }),
    step("Click Allocate the work to see the activities still waiting, and place the rest of the BOQ the same way.", async ({ page }) => {
      await page.getByRole("link", { name: "Allocate the work" }).click();
      const filter = page.getByRole("status").filter({ hasText: /activities name work that has no allocation yet/ });
      await scrollTo(filter);
      await point(filter);
    }),
  ],
});
