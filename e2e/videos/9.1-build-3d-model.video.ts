/**
 * Help video 9.1, "Build a tower's 3D model in a minute" (docs/video-series.md, section 4), from walkthrough steps 25,
 * 26 and 27. Start state T0: the rich sample company's building project with its two towers, floors, work and
 * progress, but no 3D shapes, so the setup card opens by itself. The project manager traces Tower 1 on the satellite
 * photo, sets its floor heights and builds it, then shapes Tower 2 the same way through Edit model.
 */
import { expect, type Locator, type Page } from "@playwright/test";
import { chapter, defineVideo, point, step } from "../../tools/help-videos/recorder";
import { createRichCompany, fixClockToday, PEOPLE, RICH, signInOffCamera } from "../../tools/help-videos/sample-company";
import { sceneAtRest, spaceBrowser, waitForScene, withoutShapes } from "../../tools/help-videos/space";

spaceBrowser();

const setupCard = (page: Page) => page.getByTestId("building-setup");
const map = (page: Page) => setupCard(page).locator(".pmis-map");
const sidePanel = (page: Page) => setupCard(page).getByRole("complementary", { name: "Footprint" });

/**
 * The outlines, as fractions of the map's box: the map opens framed on the site boundary, so they land on the same
 * spots of the satellite photo on every render. Tower 1 is the long roof in the middle of the site, Tower 2 sits east of it, inside the site boundary, so the 3D view shows both side by side.
 */
const TOWER_1 = [
  [0.583, 0.44],
  [0.668, 0.444],
  [0.67, 0.738],
  [0.587, 0.742],
] as const;
const TOWER_2 = [
  [0.726, 0.423],
  [0.78, 0.419],
  [0.795, 0.693],
  [0.736, 0.701],
] as const;

async function at(locator: Locator, [fx, fy]: readonly [number, number]) {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width * fx, y: box.y + box.height * fy };
}

/** Clicks a corner; the recording draws the pointer moving there. */
async function clickCorner(page: Page, corner: readonly [number, number]) {
  const { x, y } = await at(map(page), corner);
  await page.mouse.click(x, y);
}

defineVideo({
  id: "9.1-build-3d-model",
  title: "Build a tower's 3D model in a minute",

  async setup(page) {
    await fixClockToday(page);
    createRichCompany();
    await withoutShapes(RICH.building.code);
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto("/");
    await page.getByRole("link", { name: RICH.building.name }).click();
    await expect(page.getByText("Physical S-curve", { exact: true })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Open the 3D view"),
    step("The 3D view shows your towers as a model, with each floor coloured by the progress you record. You need towers and floors under Locations, with work assigned to them. See video 3.5."),
    step("Open your project, and click 3D view in the project menu.", async ({ page }) => {
      await page.getByRole("link", { name: "3D view", exact: true }).click();
      await expect(setupCard(page).getByText("Which tower?", { exact: true })).toBeVisible();
    }),
    step("There is no drawing file to upload. The model builds itself from a few questions, so the setup card opens by itself.", async ({ page }) => {
      await point(setupCard(page).getByRole("list", { name: "Steps" }).getByText("Floors", { exact: true }));
    }),
    step("This project has two towers, and you shape one at a time. Click Tower 1.", async ({ page }) => {
      await setupCard(page).getByRole("button", { name: /^Tower 1/ }).click();
      await expect(map(page)).toHaveAttribute("data-ready", "true", { timeout: 20_000 });
    }),

    chapter("Trace the footprint"),
    step("The footprint is the outline of the tower on the ground. Its floors stack on it.", async ({ page }) => {
      await point(setupCard(page).getByRole("list", { name: "Steps" }).getByText("Footprint", { exact: true }));
    }),
    step("The map opens on your site boundary, the dashed line. Click Satellite: on the photo, you can trace the roof.", async ({ page }) => {
      await setupCard(page).getByRole("radio", { name: "Satellite" }).click();
      await expect(setupCard(page).getByRole("radio", { name: "Satellite" })).toHaveAttribute("aria-checked", "true");
      await page.waitForLoadState("networkidle");
    }),
    step("Click each corner of the outline in turn.", async ({ page }) => {
      for (const corner of TOWER_1.slice(0, 2)) await clickCorner(page, corner);
    }),
    step("Area and Perimeter follow every click, and so does the count of corners.", async ({ page }) => {
      for (const corner of TOWER_1.slice(2)) await clickCorner(page, corner);
      await expect(sidePanel(page)).toContainText("4 corners");
    }),
    step(
      "To close the outline, click the first corner again. The footer now says Looks good.",
      async ({ page }) => {
        await clickCorner(page, TOWER_1[0]);
        await expect(sidePanel(page)).toContainText("Closed outline");
        await point(setupCard(page).getByText("Looks good", { exact: true }));
      },
      { poster: true },
    ),
    step("To adjust a corner, drag it. Undo takes back the last change, and Start again clears the outline.", async ({ page }) => {
      const from = await at(map(page), TOWER_1[2]);
      await page.mouse.move(from.x, from.y, { steps: 10 });
      await page.mouse.down();
      await page.mouse.move(from.x + 6, from.y + 8, { steps: 15 });
      await page.mouse.up();
      await point(sidePanel(page).getByRole("button", { name: "Undo" }));
    }),
    step("Click Continue.", async ({ page }) => {
      await setupCard(page).getByRole("button", { name: "Continue" }).click();
      await expect(setupCard(page).getByLabel("Typical floor height")).toBeVisible();
      await expect(page.getByTestId("space-preview")).toBeVisible();
    }),

    chapter("Ground floor and heights"),
    step("Choose the floor at ground level. Here it is Floor 1, so no floors go below ground.", async ({ page }) => {
      await point(setupCard(page).getByLabel("Floor at ground level"));
    }),
    step("Three heights build every floor: the ground floor, each typical floor above it, and each floor below ground.", async ({ page }) => {
      await point(setupCard(page).getByLabel("Ground floor height", { exact: true }));
      await point(setupCard(page).getByLabel("Typical floor height"));
    }),
    step("In this tower, a typical floor is 3.2 metres. Click plus until it reads 3.2.", async ({ page }) => {
      const field = setupCard(page).getByLabel("Typical floor height");
      const more = field.locator("xpath=following-sibling::button[1]");
      for (let i = 0; i < 4; i++) await more.click();
      await expect(field).toHaveValue("3.2");
    }),
    step("The preview and the elevation drawing follow every answer. The tiles show the floor count, the height and the built-up area.", async ({ page }) => {
      await point(setupCard(page).getByText(/^Top at /));
    }),

    chapter("Save and build"),
    step("Click Save and build.", async ({ page }) => {
      await setupCard(page).getByRole("button", { name: "Save and build" }).click();
      await expect(page.getByText("Tower 1 is in the model")).toBeVisible();
      await waitForScene(page);
    }),
    step("The camera flies in to your tower. Each floor is coloured by its progress, as the legend shows.", async ({ page }) => {
      await sceneAtRest(page);
      await point(page.getByRole("radiogroup", { name: "Colour by" }).getByRole("radio", { name: "Progress", exact: true }));
    }),
    step("Now the second tower. Click Edit model, at the top right.", async ({ page }) => {
      await page.getByTestId("space-edit-model").click();
      await expect(setupCard(page).getByText("Which tower?", { exact: true })).toBeVisible();
    }),
    step("Tower 1 is marked Shaped. Click Tower 2.", async ({ page }) => {
      await point(setupCard(page).getByText("Shaped", { exact: true }));
      await setupCard(page).getByRole("button", { name: /^Tower 2/ }).click();
      await expect(map(page)).toHaveAttribute("data-ready", "true", { timeout: 20_000 });
    }),
    step("Tower 1 shows on the map in grey, as Other towers. So you trace the second tower beside it, not on top of it.", async ({ page }) => {
      await page.waitForLoadState("networkidle");
      await point(map(page).getByText("Other towers", { exact: true }));
    }),
    step("Click its corners in turn.", async ({ page }) => {
      for (const corner of TOWER_2.slice(0, 3)) await clickCorner(page, corner);
    }),
    step("Then the last corner, and the first one again, to close the outline.", async ({ page }) => {
      for (const corner of [TOWER_2[3], TOWER_2[0]]) await clickCorner(page, corner);
      await expect(sidePanel(page)).toContainText("Closed outline");
    }),
    step("Click Continue. Set the same typical height, 3.2 metres, and click Save and build.", async ({ page }) => {
      await setupCard(page).getByRole("button", { name: "Continue" }).click();
      const field = setupCard(page).getByLabel("Typical floor height");
      await expect(field).toBeVisible();
      await field.fill("3.2");
      await setupCard(page).getByRole("button", { name: "Save and build" }).click();
      await expect(page.getByText("Tower 2 is in the model")).toBeVisible();
      await waitForScene(page);
    }),
    step("Both towers are in the model, each floor in its place and coloured by its progress.", async ({ page }) => {
      await sceneAtRest(page);
      // Off the model and its labels, so nothing is covered.
      await page.mouse.move(1180, 560, { steps: 10 });
    }),
    step("The shapes only place your floors. Progress stays with the floors, so you can change the model at any time."),
  ],
});
