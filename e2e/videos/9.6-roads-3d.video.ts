/**
 * Help video 9.6, "Roads in 3D - layers, section cut and fly along" (docs/video-series.md, section 4), from walkthrough
 * steps 35 and 36 and the demo script, section 6a; both steps were run by script before this video was made, and work
 * as the guides say. The project manager opens the rich sample company's road in 3D, sets its cross-section, peels the
 * layers, opens the section cut, follows last month's failed compaction test (the seed's range correction on the
 * subgrade, relaid today) and flies along the road. The terrain comes from the internet, as for a customer.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, step } from "../../tools/help-videos/recorder";
import { createRichCompany, fixClockToday, PEOPLE, RICH, signInOffCamera } from "../../tools/help-videos/sample-company";
import { sceneAtRest, spaceBrowser, waitForScene } from "../../tools/help-videos/space";

spaceBrowser();

const setupCard = (page: Page) => page.getByTestId("road-setup");
const chips = (page: Page) => page.getByRole("group", { name: "Layers shown" });
const slicer = (page: Page) => page.getByTestId("section-slicer");
const slider = (page: Page) => page.getByRole("slider", { name: "Timeline date" });
const table = (page: Page) => page.getByTestId("space-table");

/** The stretch with the seed's range correction: late last month, a stretch of subgrade was taken out for rework. */
const CORRECTION_STRETCH = "Stretch 20+000 to 24+000";

/** The section card's row of a layer. */
const layerRow = (page: Page, layer: string) => slicer(page).getByRole("row").filter({ has: page.getByRole("cell", { name: layer, exact: true }) });

defineVideo({
  id: "9.6-roads-3d",
  title: "Roads in 3D - layers, section cut and fly along",

  async setup(page) {
    await fixClockToday(page);
    createRichCompany();
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto("/");
    await page.getByRole("link", { name: RICH.road.name }).click();
    await expect(page.getByRole("link", { name: "Open in 3D" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Set the cross-section"),
    step("Roads are drawn in 3D too: the pavement as a stack of layers, along the road's line, on the ground. You need the alignment imported; see video 8.4."),
    step("On the road's Overview, click Open in 3D on the road map.", async ({ page }) => {
      await page.getByRole("link", { name: "Open in 3D" }).click();
      await waitForScene(page, { terrain: true });
      await sceneAtRest(page);
    }),
    step("A layer is one course of the road, such as GSB or WMM. Each one is coloured where it is laid, on the left and the right side.", async ({ page }) => {
      await point(chips(page).getByRole("button", { name: "Subgrade", exact: true }));
    }),
    step("Heights are exaggerated, so a 40 millimetre course still shows on a road of 24 kilometres."),
    step("The road's cross-section is set once. To change it, click Edit model, at the top right.", async ({ page }) => {
      await page.getByTestId("space-edit-model").click();
      await expect(setupCard(page)).toBeVisible();
    }),
    step("Under Widths, set the carriageway on each side, the median between them, and the shoulders. A median of 0 makes an undivided road.", async ({ page }) => {
      await point(setupCard(page).getByLabel("Carriageway per side"));
      await point(setupCard(page).getByLabel("Median", { exact: true }));
    }),
    step("Under Layers, top down, untick a layer the road does not have, or change a thickness in millimetres.", async ({ page }) => {
      await point(setupCard(page).getByText("LAYERS, TOP DOWN").or(setupCard(page).getByText("Layers, top down", { exact: true })).first());
    }),
    step("The section drawing and the tiles follow every answer. True scale shows the real proportions.", async ({ page }) => {
      await setupCard(page).getByText("True scale", { exact: true }).first().click();
      await page.waitForTimeout(1200);
      await setupCard(page).getByText("Exaggerated", { exact: true }).first().click();
    }),
    step(
      "On this road, the shoulders are 2 metres wide, not 1.5. Change it, and click Save and build.",
      async ({ page }) => {
        const shoulder = setupCard(page).getByLabel("Shoulder per side");
        await shoulder.click();
        await shoulder.fill("");
        await shoulder.pressSequentially("2", { delay: 120 });
        await expect(setupCard(page)).toContainText("Ready to build");
        await setupCard(page).getByRole("button", { name: "Save and build" }).click();
        await expect(page.getByText("Cross-section saved")).toBeVisible();
      },
    ),
    step("The road is drawn again with the wider shoulders, and the camera flies back along it.", async ({ page }) => {
      await waitForScene(page, { terrain: true });
      // The camera first holds above the road, then flies in: wait the hold out before waiting for it to rest.
      await page.waitForTimeout(1500);
      await sceneAtRest(page);
    }),

    chapter("Peel the layers"),
    step(
      "Click Peel, or press E. The layers lift apart, so you see what is laid under the top course.",
      async ({ page }) => {
        await page.getByTestId("road-peel").click();
        await expect(page.getByTestId("road-peel")).toHaveAttribute("aria-pressed", "true");
        await sceneAtRest(page);
      },
      { poster: true },
    ),
    step("What is under the surface is the costly part, and nobody sees it once it is covered."),
    step("Click Peel again to close them up. The chips turn one layer off and on: click BC to hide the top course.", async ({ page }) => {
      await page.getByTestId("road-peel").click();
      await sceneAtRest(page);
      await chips(page).getByRole("button", { name: "BC", exact: true }).click();
      await expect(chips(page).getByRole("button", { name: "BC", exact: true })).toHaveAttribute("aria-pressed", "false");
    }),
    step("Click it again to show it. To see one layer alone, hold Alt and click its chip.", async ({ page }) => {
      await chips(page).getByRole("button", { name: "BC", exact: true }).click();
      await expect(chips(page).getByRole("button", { name: "BC", exact: true })).toHaveAttribute("aria-pressed", "true");
    }),

    chapter("Section cut"),
    step("Click Section, or press S. The cut opens where there is something to see: the first stretch behind plan.", async ({ page }) => {
      await page.getByTestId("road-section").click();
      await expect(slicer(page)).toBeVisible();
      await sceneAtRest(page);
    }),
    step("The card draws the layers to scale, with each one's status on the left and the right side: Done, Behind plan, or Not started.", async ({ page }) => {
      await point(slicer(page).getByRole("row").getByText("Behind plan").first());
    }),
    step("Step along the road with the arrows, or drag the chainage ruler. Press Escape to close the cut.", async ({ page }) => {
      await slicer(page).getByRole("button", { name: /^On / }).click();
      await page.waitForTimeout(500);
      await slicer(page).getByRole("button", { name: /^On / }).click();
      await page.waitForTimeout(900);
      await page.keyboard.press("Escape");
      await expect(slicer(page)).toHaveCount(0);
    }),

    chapter("The failed compaction test"),
    step("Late last month, a compaction test failed on part of the subgrade, and that work was taken back off the record. The correction is a new entry; nothing is deleted."),
    step("Step the time slider back to last month: click it, and press the left arrow.", async ({ page }) => {
      const now = Number(await slider(page).getAttribute("aria-valuenow"));
      await slider(page).focus();
      await page.keyboard.press("ArrowLeft");
      await expect(slider(page)).toHaveAttribute("aria-valuenow", String(now - 1));
    }),
    step("Open the table with T, and select the stretch from kilometre 20 to kilometre 24.", async ({ page }) => {
      await page.getByTestId("space-table-toggle").click();
      const row = table(page).getByRole("row").filter({ has: page.getByText(CORRECTION_STRETCH, { exact: true }) }).first();
      await row.click();
      await expect(row).toHaveAttribute("aria-current", "true");
      await page.getByTestId("space-table-toggle").click();
      await expect(table(page)).toHaveCount(0);
      await sceneAtRest(page);
    }),
    step("Click Section. The cut opens on the correction: the subgrade there is missing, and shows Behind plan.", async ({ page }) => {
      await page.getByTestId("road-section").click();
      await expect(layerRow(page, "Subgrade").getByText("Behind plan")).toHaveCount(2);
      await sceneAtRest(page);
      await point(layerRow(page, "Subgrade").getByText("Behind plan").first());
    }),
    step("Step the slider on to today. The stretch was laid again, and shows Done. The replay shows the rework as it happened.", async ({ page }) => {
      await slider(page).focus();
      await page.keyboard.press("ArrowRight");
      await expect(layerRow(page, "Subgrade").getByText("Done")).toHaveCount(2);
      await point(layerRow(page, "Subgrade").getByText("Done").first());
    }),

    chapter("Fly along"),
    step("Close the cut, and the panel. Click Fly along, or press G. The camera flies down the road at a steady speed, with the chainage below.", async ({ page }) => {
      await page.keyboard.press("Escape");
      await expect(slicer(page)).toHaveCount(0);
      await page.getByRole("button", { name: "Close panel" }).click();
      await sceneAtRest(page);
      await page.getByTestId("road-fly").click();
      await expect(page.getByTestId("fly-hud")).toBeVisible();
    }),
    step("Watch the layers pass by, each in its own colour where it is laid.", async ({ page }) => {
      await page.waitForTimeout(3000);
    }),
    step("Press Escape, or click Stop, to end the flight.", async ({ page }) => {
      await page.getByTestId("fly-hud").getByRole("button", { name: "Stop" }).click();
      await expect(page.getByTestId("fly-hud")).toHaveCount(0);
      await sceneAtRest(page);
    }),
    step("The terrain button, beside Fly along, switches between the real ground and flat ground.", async ({ page }) => {
      await page.getByRole("button", { name: "Terrain" }).click();
      await page.waitForTimeout(1500);
      await page.getByRole("button", { name: "Terrain" }).click();
      await waitForScene(page, { terrain: true });
    }),
  ],
});
