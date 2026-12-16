/**
 * Help video 9.4, "Replay the job month by month, and share a view" (docs/video-series.md, section 4), from walkthrough
 * steps 32 and 33 and the demo script, section 6a. The project manager replays the rich sample company's building from
 * the first month, runs past today into the plan, opens the table, goes full screen, and shares the view. The browser's
 * address bar is not in the recording, so the shared link is told and shown by opening it again, never read.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, step } from "../../tools/help-videos/recorder";
import { createRichCompany, fixClockToday, PEOPLE, RICH, signInOffCamera } from "../../tools/help-videos/sample-company";
import { sceneAtRest, spaceBrowser, waitForScene } from "../../tools/help-videos/space";

spaceBrowser();

const slider = (page: Page) => page.getByRole("slider", { name: "Timeline date" });
const table = (page: Page) => page.getByTestId("space-table");

/** Waits until the replay has stopped on its own, at the last month of the plan. */
async function playedOut(page: Page) {
  await expect(page.getByRole("button", { name: "Play" })).toBeVisible({ timeout: 60_000 });
}

defineVideo({
  id: "9.4-replay-and-share",
  title: "Replay the job month by month, and share a view",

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
    chapter("Play the timeline"),
    step("The time slider at the bottom replays your job month by month: the plan against the work done. You need a 3D model with a frozen baseline."),
    step("To start from the first month of the job, select the slider and press Home.", async ({ page }) => {
      await slider(page).focus();
      await page.keyboard.press("Home");
      await expect(slider(page)).toHaveAttribute("aria-valuenow", "0");
      await sceneAtRest(page);
    }),
    step(
      "Now press play. Watch the building fill, month by month, and watch Achieved, Planned and Gap beside the slider follow it.",
      async ({ page }) => {
        await page.getByRole("button", { name: "Play" }).click();
        await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
        // Off the figures, so they can be read while they change.
        await page.mouse.move(1180, 520, { steps: 10 });
      },
    ),
    step("Where the gap starts to grow, the slip started. Tower 2 falls behind as the months pass.", async ({ page }) => {
      await playedOut(page);
    }),

    chapter("Plan only after today"),
    step("The replay ran on past today. There, the slider is hatched and says Plan only.", async ({ page }) => {
      await point(page.getByText("Plan only", { exact: true }).first());
    }),
    step("Work done cannot be in the future, so after today only the plan moves. The work done stays as it is today.", async ({ page }) => {
      await sceneAtRest(page);
    }),
    step("The arrow keys step one month back, or on.", async ({ page }) => {
      await slider(page).focus();
      for (let i = 0; i < 2; i++) {
        await page.keyboard.press("ArrowLeft");
        await page.waitForTimeout(450);
      }
    }),
    step("Step back until the slider reads Today again. Work recorded today shows only once the slider is back at today.", async ({ page }) => {
      for (let i = 0; i < 24 && /[?&]at=/.test(page.url()); i++) {
        await page.keyboard.press("ArrowLeft");
        await page.waitForTimeout(150);
      }
      await expect(page).not.toHaveURL(/[?&]at=/);
      await sceneAtRest(page);
    }),

    chapter("The table"),
    step("Click the table button, at the top right, or press T.", async ({ page }) => {
      await page.getByTestId("space-table-toggle").click();
      await expect(table(page).getByRole("table")).toBeVisible();
    }),
    step(
      "The table lists every location with its Reported, Planned, Variance and AI figures, as of the slider's date. It gives the colours in words.",
      async ({ page }) => {
        await point(table(page).getByRole("columnheader", { name: /Variance/ }));
      },
      { poster: true },
    ),
    step("Click a column heading to sort by it. Click Variance twice, and the floors furthest behind plan come to the top.", async ({ page }) => {
      const variance = table(page).getByRole("columnheader", { name: /Variance/ });
      await variance.click();
      await page.waitForTimeout(600);
      await variance.click();
      await expect(table(page).getByRole("row").nth(1)).toContainText(/[-\u2212]\d/);
    }),
    step("Click a row to select its location in the model.", async ({ page }) => {
      const row = table(page).getByRole("row").nth(1);
      await row.click();
      await expect(row).toHaveAttribute("aria-current", "true");
      await expect(page.getByRole("complementary", { name: "Selected location" })).toBeVisible();
      await page.getByTestId("space-table-toggle").click();
      await sceneAtRest(page);
    }),

    chapter("Full screen"),
    step("For a meeting or a wall screen, click Full screen, or press F. The app's menu hides.", async ({ page }) => {
      await page.getByTestId("space-immersive").click();
      await expect(page.getByTestId("space-immersive")).toHaveAccessibleName("Leave full screen");
      await sceneAtRest(page);
    }),
    step("To leave it, press Escape, or click the same button, now named Leave full screen.", async ({ page }) => {
      await page.getByTestId("space-immersive").click();
      await expect(page.getByTestId("space-immersive")).toHaveAccessibleName("Full screen");
    }),

    chapter("Share a link"),
    step("Everything you choose is kept in the page address: the floor, the colour mode, the date, the camera view and explode.", async ({ page }) => {
      await page.getByRole("radiogroup", { name: "Colour by" }).getByRole("radio", { name: "Variance", exact: true }).click();
      await page.getByTestId("space-explode").click();
      await sceneAtRest(page);
    }),
    step("Copy the address from your browser and send it to a colleague. It opens on the same view.", async ({ page }) => {
      await page.goto(page.url());
      await waitForScene(page);
      await expect(page.getByRole("complementary", { name: "Selected location" })).toBeVisible();
      await sceneAtRest(page);
    }),
    step("Your colleague sees only what their role may see. A link says look at this, without a screenshot."),
  ],
});
