/**
 * Help video 9.5, "Change the 3D model" (docs/video-series.md, section 4), from walkthrough step 34, which was
 * hand-tested by script before this video was made (it works as the guide says). The project manager selects Tower 1
 * of the rich sample company's building, opens Edit model on its saved answers, raises the typical floor height from
 * 3.0 to 3.2 metres and builds again; the tower's progress stays as it was.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, step } from "../../tools/help-videos/recorder";
import { createRichCompany, fixClockToday, PEOPLE, RICH, signInOffCamera } from "../../tools/help-videos/sample-company";
import { restOnTile, sceneAtRest, sceneLabel, spaceBrowser, waitForScene } from "../../tools/help-videos/space";

spaceBrowser();

const panel = (page: Page) => page.getByRole("complementary", { name: "Selected location" });
const reported = (page: Page) => panel(page).getByRole("region", { name: "Figures" }).getByRole("term").filter({ hasText: /^\s*Reported\s*$/ });
const setupCard = (page: Page) => page.getByTestId("building-setup");

/** The figure Reported shows for Tower 1 before the change, to check it is the same after. */
let before = "";

defineVideo({
  id: "9.5-change-3d-model",
  title: "Change the 3D model",

  async setup(page) {
    await fixClockToday(page);
    createRichCompany();
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto("/");
    await page.getByRole("link", { name: RICH.building.name }).click();
    await page.getByRole("link", { name: "3D view", exact: true }).click();
    await waitForScene(page);
    await sceneAtRest(page);
    await page.mouse.move(683, 300);
  },

  script: [
    chapter("Edit model"),
    step("When a footprint was traced wrongly, or a floor height is not right, you change the model, and keep every figure. See video 9.1 first."),
    step("Select the tower: click its label.", async ({ page }) => {
      await sceneLabel(page, "Tower 1").click();
      await expect(panel(page).getByRole("heading", { level: 2 })).toHaveText("Tower 1");
      before = (await reported(page).locator("xpath=following-sibling::dd[1]").textContent())!.trim();
      await sceneAtRest(page);
    }),
    step("Click Edit model, the pencil and ruler button at the top right.", async ({ page }) => {
      await page.getByTestId("space-edit-model").click();
      await expect(setupCard(page).locator(".pmis-map")).toHaveAttribute("data-ready", "true", { timeout: 20_000 });
    }),
    step("The setup opens on the tower you selected, with its saved outline. To correct it, drag a corner. Here the outline is right, so click Continue.", async ({ page }) => {
      await point(setupCard(page).getByText("Closed outline", { exact: true }));
      await setupCard(page).getByRole("button", { name: "Continue" }).click();
      await expect(setupCard(page).getByLabel("Typical floor height")).toBeVisible();
    }),

    chapter("Change a height"),
    step(
      "Your saved answers are filled in. This tower's typical floors are 3.2 metres, not 3. Click plus until it reads 3.2.",
      async ({ page }) => {
        const field = setupCard(page).getByLabel("Typical floor height");
        const more = field.locator("xpath=following-sibling::button[1]");
        for (let i = 0; i < 4; i++) await more.click();
        await expect(field).toHaveValue("3.2");
      },
      { poster: true },
    ),
    step("The tiles, the preview and the elevation drawing show the taller tower before you save.", async ({ page }) => {
      await point(setupCard(page).getByText(/^Top at /));
    }),

    chapter("Save and build"),
    step("Click Save and build. The tower is built again from your answers, and the camera flies back to it.", async ({ page }) => {
      await setupCard(page).getByRole("button", { name: "Save and build" }).click();
      await expect(page.getByText("Tower 1 is in the model")).toBeVisible();
      await waitForScene(page);
      await sceneAtRest(page);
    }),
    step("The floors stand taller, and each still sits on the one below. The tower's progress is the same as before.", async ({ page }) => {
      await expect(reported(page).locator("xpath=following-sibling::dd[1]")).toHaveText(before);
      await restOnTile(page, reported(page));
    }),
    step("Shapes only place your floors; progress stays with the floors. To leave the setup without saving, close it with the cross, and the model stays as it was."),
  ],
});
