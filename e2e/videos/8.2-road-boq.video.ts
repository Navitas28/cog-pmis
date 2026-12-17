/**
 * Help video 8.2, "Road BOQ - assign work by layer and stretch" (docs/video-series.md, section 4), from walkthrough
 * step 16 (docs/guides/walkthrough/16-road-project.md), actions 5 and 6. Customer-worded narration; the guide stays
 * tester-worded. Starts on R1 (tools/help-videos/states-import.ts), the road of video 8.1, and ends on R2. The BOQ is
 * the road BOQ sample under this road's name.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { fixClock } from "../../tools/help-videos/states";
import { buildRoadState, roadBoqFile } from "../../tools/help-videos/states-import";

const drawer = (page: Page) => page.getByRole("dialog");
const row = (page: Page, code: string) => page.locator(".ag-row", { has: page.getByRole("gridcell", { name: code, exact: true }) }).first();

defineVideo({
  id: "8.2-road-boq",
  title: "Road BOQ - assign work by layer and stretch",

  async setup(page) {
    await fixClock(page);
    const id = await buildRoadState("R1");
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto(`/projects/${id}/locations`);
    await expect(page.getByText("7+500 to 10+000", { exact: true }).first()).toBeVisible();
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Import the road BOQ"),
    step("Your road is split into stretches. Now bring in its BOQ, the bill of quantities: each item of work with its quantity and rate."),
    step("Open BOQ, and click Import Excel.", async ({ page }) => {
      await page.getByRole("link", { name: "BOQ", exact: true }).click();
      await page.getByRole("button", { name: "Import Excel" }).first().click();
      await expect(page.getByRole("button", { name: "Choose file" })).toBeVisible();
    }),
    step("Click Choose file, and pick your road BOQ. Its columns are matched by their headings, as for any BOQ.", async ({ page }) => {
      const file = await roadBoqFile();
      const chooser = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: "Choose file" }).click();
      await (await chooser).setFiles(file);
      await expect(page.getByRole("button", { name: "Check rows" })).toBeVisible();
    }),
    step("Click Check rows. Every row can be imported.", async ({ page }) => {
      await page.getByRole("button", { name: "Check rows" }).click();
      await expect(page.getByText("Every row can be imported")).toBeVisible();
    }),
    step("Click Import.", async ({ page }) => {
      await page.getByRole("button", { name: /^Import \d+ rows$/ }).click();
      await expect(page.getByText(/^Imported: \d+ new/)).toBeVisible();
    }),
    step("The items come in under their groups: earthwork, the granular and bituminous courses, and cross drainage.", async ({ page }) => {
      await point(page.getByRole("gridcell", { name: "GRANULAR AND BITUMINOUS COURSES", exact: true }));
    }),

    chapter("Choose the layer"),
    step("A road is built in layers, one course on another: GSB, then WMM, then DBM and BC on top. Each item is laid in one layer."),
    step("Take the wet mix macadam, the WMM. Click its bar in the Assigned to locations column.", async ({ page }) => {
      await row(page, "B2").locator('[col-id="assigned"]').getByRole("button").click();
      await expect(drawer(page).getByText("Assign the quantity to locations")).toBeVisible();
    }),

    chapter("Spread over stretches"),
    step("Keep Spread over many. Under, choose Package 1. Spread over every, choose Stretch.", async ({ page }) => {
      const under = drawer(page).getByLabel("Under");
      await under.hover();
      await under.selectOption({ label: "Package 1" });
      const every = drawer(page).getByLabel("Spread over every");
      await every.hover();
      await every.selectOption({ label: "Stretch" });
    }),
    step(
      "Then choose the layer, WMM. Progress on site is reported by this layer, along the chainage.",
      async ({ page }) => {
        const layer = drawer(page).getByLabel("Layer");
        await layer.hover();
        await layer.selectOption({ label: "WMM" });
      },
      { poster: true },
    ),
    step("Click Spread. The 45,000 cubic metres are split over the 4 stretches by their length: 11,250 on each.", async ({ page }) => {
      await drawer(page).getByRole("button", { name: /^Spread \d/ }).click();
      await expect(drawer(page).getByText("Fully assigned")).toBeVisible();
      await point(drawer(page).getByText("Current assignments"));
    }),
    step("Each stretch now carries its share of the WMM, and the tiles count what is placed. Spread the other layers the same way, and place the culvert item at the culvert.", async ({ page }) => {
      await drawer(page).getByRole("button", { name: "Close" }).click();
      await point(page.getByText("Assigned to locations", { exact: true }).first());
    }),
    step("Next, record the WMM laid on site over a chainage range, in video 8.3."),
  ],
});
