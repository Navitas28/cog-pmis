/**
 * Help video 9.2, "Read the building in 3D - colours, views and explode" (docs/video-series.md, section 4), from
 * walkthrough steps 28 and 31 and the demo script, section 6a. The project manager reads the 3D view of the rich sample
 * company's building project: progress colours and labels, the camera views, explode and isolate, then the four
 * colour modes. Figures move with the recording day, so the narration reads none.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, step } from "../../tools/help-videos/recorder";
import { createRichCompany, fixClockToday, PEOPLE, RICH, signInOffCamera } from "../../tools/help-videos/sample-company";
import { sceneAtRest, sceneCanvas, sceneLabel, spaceBrowser, waitForScene } from "../../tools/help-videos/space";

spaceBrowser();

const mode = (page: Page, name: string) => page.getByRole("radiogroup", { name: "Colour by" }).getByRole("radio", { name, exact: true });
const view = (page: Page, name: string) => page.getByRole("radiogroup", { name: "Camera view" }).getByRole("radio", { name, exact: true });
const legend = (page: Page, name: string) => page.getByRole("list", { name: `${name} legend` });

/** A floor's spot in the canvas: a little inside the dot its label's leader line ends on, on the floor itself. */
async function floorSpot(page: Page) {
  const label = sceneCanvas(page).locator('[data-shown="1"]').filter({ has: page.getByText(/^Floor \d+$/) }).nth(2);
  const dot = label.locator("xpath=./span[1]/span[1]");
  const box = (await dot.boundingBox())!;
  return { x: box.x - 14, y: box.y + box.height / 2 + 2 };
}

defineVideo({
  id: "9.2-read-building-3d",
  title: "Read the building in 3D - colours, views and explode",

  async setup(page) {
    await fixClockToday(page);
    createRichCompany();
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto("/");
    await page.getByRole("link", { name: RICH.building.name }).click();
    await expect(page.getByText("Floors by tower", { exact: true })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Progress colours"),
    step("This video is for everyone who reads the 3D view of a project. Its model is built once; see video 9.1."),
    step("On the project Overview, click Open in 3D on the Floors by tower card.", async ({ page }) => {
      await page.getByRole("link", { name: "Open in 3D" }).click();
      await waitForScene(page);
      await sceneAtRest(page);
    }),
    step(
      "Each floor is coloured by its progress, weighted by the value of its work. The darker the violet, the more is done.",
      async ({ page }) => {
        await point(legend(page, "Progress").getByText("Done", { exact: true }));
      },
      { poster: true },
    ),
    step("Each tower and floor has a label with its figure. Tower 1 is further along than Tower 2, whose top floors have not started.", async ({ page }) => {
      await point(sceneLabel(page, "Tower 2"));
    }),
    step("An amber outline and dot mark a floor more than 5 points behind its plan. Points are percentage points: 40 percent against 45 percent is 5 points behind.", async ({ page }) => {
      await point(legend(page, "Progress").getByText("Over 5 pts behind plan", { exact: true }));
    }),
    step("Labels never cover each other, so some hide. Zoom in, or explode the floors, to see the rest."),

    chapter("Camera views"),
    step("The views at the top right turn the camera. Click Top Plan to look down from above.", async ({ page }) => {
      await view(page, "Top Plan").click();
      await sceneAtRest(page);
    }),
    step("South looks at the building from the south side.", async ({ page }) => {
      await view(page, "South").click();
      await sceneAtRest(page);
    }),
    step("And East, from the east side. The camera glides to each view, so you never lose your bearings.", async ({ page }) => {
      await view(page, "East").click();
      await sceneAtRest(page);
    }),
    step("Click 3D Iso to come back to the usual view.", async ({ page }) => {
      await view(page, "3D Iso").click();
      await sceneAtRest(page);
    }),
    step("You can also drag on an empty part of the scene to turn the model around.", async ({ page }) => {
      const box = (await sceneCanvas(page).boundingBox())!;
      const [x, y] = [box.x + box.width * 0.62, box.y + box.height * 0.82];
      await page.mouse.move(x, y, { steps: 4 });
      await page.mouse.down();
      await page.mouse.move(x - 140, y, { steps: 16 });
      await page.mouse.up();
    }),
    step("And scroll to zoom in, or out.", async ({ page }) => {
      for (let i = 0; i < 2; i++) {
        await page.mouse.wheel(0, -100);
        await page.waitForTimeout(150);
      }
      await sceneAtRest(page);
    }),
    step("Whenever you want the usual view back, click 3D Iso.", async ({ page }) => {
      await view(page, "3D Iso").click();
      await sceneAtRest(page);
    }),

    chapter("Explode and isolate"),
    step("Click Explode. The floors pull apart, so you can see every floor and its label.", async ({ page }) => {
      await page.getByTestId("space-explode").click();
      await sceneAtRest(page);
    }),
    step("Click it again to put them back.", async ({ page }) => {
      await page.getByTestId("space-explode").click();
      await sceneAtRest(page);
    }),
    step("To see one floor alone, double-click it. The others fade, and its panel opens; video 9.3 explains the panel.", async ({ page }) => {
      const { x, y } = await floorSpot(page);
      await page.mouse.move(x, y, { steps: 12 });
      await page.mouse.dblclick(x, y);
      await expect(page.getByRole("complementary", { name: "Selected location" })).toBeVisible();
      await sceneAtRest(page);
    }),
    step("Press Escape, and the other floors return. Each Escape steps up one level, from the floor to its tower.", async ({ page }) => {
      await page.keyboard.press("Escape");
      await sceneAtRest(page);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("complementary", { name: "Selected location" }).getByRole("heading", { level: 2 })).toHaveText(/^Tower /);
      await sceneAtRest(page);
    }),
    step("Close the panel with its cross, at the top right.", async ({ page }) => {
      await page.getByRole("button", { name: "Close panel" }).click();
      await expect(page.getByRole("complementary", { name: "Selected location" })).toHaveCount(0);
      await sceneAtRest(page);
    }),

    chapter("Four colour modes"),
    step("The colour switch asks four questions of the same building. Click Variance.", async ({ page }) => {
      await mode(page, "Variance").click();
      await expect(legend(page, "Variance")).toBeVisible();
    }),
    step("Variance is how far a floor is ahead of its plan, or behind it. Green is ahead, lavender is on plan, and amber is behind.", async ({ page }) => {
      await point(legend(page, "Variance").getByText("More than 5 pts behind plan", { exact: true }));
    }),
    step("Click Schedule. Each floor is not started, on track, delayed, or done.", async ({ page }) => {
      await mode(page, "Schedule").click();
      await expect(legend(page, "Schedule")).toBeVisible();
      await point(legend(page, "Schedule").getByText("Done", { exact: true }));
    }),
    step("Click AI vs reported. It compares what your site reported with what Photon, the camera AI, estimated from site photos.", async ({ page }) => {
      await mode(page, "AI vs reported").click();
      await expect(legend(page, "AI vs reported")).toBeVisible();
    }),
    step("The strongest colour marks floors where the two differ by 10 points or more. Floors without a photo show as No AI estimate.", async ({ page }) => {
      await point(legend(page, "AI vs reported").getByText("No AI estimate", { exact: true }));
    }),
    step("Click Progress to come back. Colour is never the only signal: the table gives the same figures in words, as video 9.4 shows.", async ({ page }) => {
      await mode(page, "Progress").click();
      await expect(legend(page, "Progress")).toBeVisible();
    }),
  ],
});
