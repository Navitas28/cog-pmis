/**
 * Help video 5.2, "Correct progress without losing history" (docs/video-series.md, section 4), from walkthrough step
 * 08, actions 8 to 12. Recorded at phone width. On start state B7 the site engineer finds that part of this morning's
 * blockwork was counted twice: they record a correction with a reason from the floor's own button, read the floor's
 * history, where the first update is unchanged, and open its photo.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { buildState, FIRST_PROGRESS, fixClock } from "../../tools/help-videos/states";

const drawer = (page: Page) => page.getByRole("dialog", { name: "Record progress update" });
const blockwork = (page: Page) => drawer(page).getByRole("listitem", { name: new RegExp(`^${FIRST_PROGRESS.quantityItem.replace(".", "\\.")} `) });
const floorRow = (page: Page) => page.getByRole("group", { name: "Floor 1", exact: true });

defineVideo({
  id: "5.2-correct-progress",
  title: "Correct progress without losing history",
  phone: true,

  async setup(page) {
    await fixClock(page);
    const id = await buildState("B7");
    await signInOffCamera(page, PEOPLE.siteEngineer);
    await page.goto(`/projects/${id}/progress`);
    await expect(page.getByText("Planned by today", { exact: true })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.mouse.move(300, 600);
  },

  script: [
    chapter("Record from the floor"),
    step("This video is for site engineers. You fix a wrong progress entry, and the history keeps what was there before."),
    step("On Progress, scroll down to Progress by location, and open Tower 1.", async ({ page }) => {
      const tower = page.getByRole("group", { name: "Tower 1", exact: true });
      await scrollTo(tower);
      await tower.getByRole("button", { name: "Expand" }).click();
      await expect(floorRow(page)).toBeVisible();
    }),
    step("Each location has a plus button. Tap it on Floor 1 to record there straight away.", async ({ page }) => {
      await scrollTo(floorRow(page));
      await floorRow(page).getByRole("button", { name: "Record progress at Floor 1" }).click();
      await expect(drawer(page)).toBeVisible();
      await expect(drawer(page).getByLabel("Location")).toHaveValue(/.+/);
    }),

    chapter("A correction with a reason"),
    step("This morning, 12.5 cubic metres of blockwork were reported here. But 2 of them were counted twice.", async ({ page }) => {
      await scrollTo(blockwork(page));
      await point(blockwork(page).getByText(/ \/ /));
    }),
    step("Progress is never overwritten. A correction is a new entry, so type minus 2.", async ({ page }) => {
      const quantity = blockwork(page).getByLabel(`Quantity done for ${FIRST_PROGRESS.quantityItem}`);
      await quantity.click();
      await quantity.pressSequentially("-2", { delay: 160 });
      await expect(drawer(page).getByLabel(/^Reason for the correction/)).toBeVisible();
    }),
    step("A correction needs a reason. The note becomes Reason for the correction. Write why.", async ({ page }) => {
      const reason = drawer(page).getByLabel(/^Reason for the correction/);
      await scrollTo(reason);
      await reason.click();
      await reason.pressSequentially("2 cubic metres counted twice in the morning update", { delay: 25 });
      // Off the words just typed.
      await point(drawer(page).getByText(/^Reason for the correction/));
    }),
    step("Tap Save.", async ({ page }) => {
      await drawer(page).getByRole("button", { name: "Save" }).click();
      await expect(drawer(page)).toBeHidden();
    }),

    chapter("The history"),
    step("Tap Floor 1 to see its history.", async ({ page }) => {
      await floorRow(page).getByText("Floor 1", { exact: true }).click();
      await expect(page.getByText("Updates at Floor 1", { exact: true })).toBeVisible();
      await scrollTo(page.getByText("Updates at Floor 1", { exact: true }));
    }),
    step(
      "The correction shows minus 2 in red, with its reason in quotes.",
      async ({ page }) => {
        await point(page.getByText(/^"2 cubic metres counted twice/));
      },
      { poster: true },
    ),
    step("Below it, this morning's update is still there, unchanged, with its photo.", async ({ page }) => {
      await scrollTo(page.getByRole("button", { name: /^Open photo IMG_/ }).first());
    }),
    step("So anyone can see what was reported, by whom and when, and why it was changed. The floor now counts 10.5 cubic metres."),

    chapter("Photos"),
    step("Photos stay with the update they belong to. Tap one to open it.", async ({ page }) => {
      await page.getByRole("button", { name: /^Open photo IMG_/ }).first().click();
      await expect(page.getByRole("dialog", { name: "Photo viewer" })).toBeVisible();
    }),
    step("The viewer shows the photo with when it was taken, and where, read from the photo itself.", async ({ page }) => {
      await point(page.getByRole("dialog", { name: "Photo viewer" }).getByText(/Taken \d/));
    }),
    step("Tap the cross to close it.", async ({ page }) => {
      await page.getByRole("button", { name: "Close viewer" }).click();
      await expect(page.getByRole("dialog", { name: "Photo viewer" })).toBeHidden();
    }),
  ],
});
