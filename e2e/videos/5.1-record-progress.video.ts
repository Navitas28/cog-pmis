/**
 * Help video 5.1, "Record progress by stage or quantity, with photos" (docs/video-series.md, section 4), from
 * walkthrough step 08, actions 1 to 7. Recorded at phone width (decided by the product owner): the site engineer of
 * the building states, on start state B6, reports today's work at Floor 1, one item by stage and one by quantity,
 * with a photo from the phone. What it records is what state B7 records (states.ts, FIRST_PROGRESS).
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { addPerson, PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { buildState, FIRST_PROGRESS, fixClock, project, sitePhoto } from "../../tools/help-videos/states";

const drawer = (page: Page) => page.getByRole("dialog", { name: "Record progress update" });
const floorRow = (page: Page) => page.getByRole("group", { name: "Floor 1", exact: true });
const item = (page: Page, code: string) => drawer(page).getByRole("listitem", { name: new RegExp(`^${code.replace(".", "\\.")} `) });

defineVideo({
  id: "5.1-record-progress",
  title: "Record progress by stage or quantity, with photos",
  phone: true,

  async setup(page) {
    await fixClock(page);
    const id = await buildState("B6");
    addPerson(PEOPLE.siteEngineer, [project().code]);
    await signInOffCamera(page, PEOPLE.siteEngineer);
    await page.goto(`/projects/${id}`);
    await expect(page.getByRole("button", { name: "Open menu" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.mouse.move(300, 600);
  },

  script: [
    chapter("Open Progress"),
    step("This video is for site engineers. You report the work done today at a floor, with photos, from your phone."),
    step("Tap the menu at the top left.", async ({ page }) => {
      await page.getByRole("button", { name: "Open menu" }).click();
      await expect(page.getByRole("link", { name: "Progress", exact: true })).toBeInViewport();
    }),
    step("Under Execution, tap Progress.", async ({ page }) => {
      await page.getByRole("link", { name: "Progress", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Progress", exact: true })).toBeVisible();
      await expect(page.getByText("Planned by today", { exact: true })).toBeVisible();
    }),
    step("Progress shows how much of the work is done, weighted by value, against what the plan expects by today.", async ({ page }) => {
      await point(page.getByText("Planned by today", { exact: true }));
    }),
    step("Tap Record progress update.", async ({ page }) => {
      await page.getByRole("button", { name: "Record progress update" }).click();
      await expect(drawer(page)).toBeVisible();
    }),

    chapter("Choose the location"),
    step("Each update is added to the history. Nothing is ever overwritten.", async ({ page }) => {
      await point(drawer(page).getByText("Each update is added to the history; nothing is overwritten."));
    }),
    step("Date of work is today. Under Location, choose Floor 1.", async ({ page }) => {
      await point(drawer(page).getByLabel("Date of work"));
      await drawer(page).getByLabel("Location").selectOption({ label: "Floor 1" });
      await expect(item(page, FIRST_PROGRESS.stageItem)).toBeVisible();
    }),
    step("You see each item of work placed at Floor 1, with how much of it is done.", async ({ page }) => {
      await scrollTo(item(page, FIRST_PROGRESS.stageItem));
      await point(item(page, FIRST_PROGRESS.stageItem).getByText(/ \/ /));
    }),

    chapter("By stage"),
    step("The concrete item has a category, Structure, so you report it by stage. A stage is a step of the work, such as shuttering.", async ({ page }) => {
      await point(item(page, FIRST_PROGRESS.stageItem).getByLabel("Stage reached"));
    }),
    step("The list shows only the stages still ahead, each with the share of the item done once it is reached.", async ({ page }) => {
      await point(item(page, FIRST_PROGRESS.stageItem).getByText(/^Stage: /));
    }),
    step(
      "Choose Reinforcement. With it, half of this item counts as done.",
      async ({ page }) => {
        await item(page, FIRST_PROGRESS.stageItem).getByLabel("Stage reached").selectOption(FIRST_PROGRESS.stage);
        await point(item(page, FIRST_PROGRESS.stageItem).getByLabel("Stage reached"));
      },
      { poster: true },
    ),

    chapter("By quantity"),
    step("For the blockwork, type the quantity done instead: 12.5 cubic metres.", async ({ page }) => {
      const quantity = item(page, FIRST_PROGRESS.quantityItem).getByLabel(`Quantity done for ${FIRST_PROGRESS.quantityItem}`);
      await scrollTo(item(page, FIRST_PROGRESS.quantityItem));
      await quantity.click();
      await quantity.pressSequentially(String(FIRST_PROGRESS.quantity), { delay: 120 });
    }),
    step("Any item can be reported by quantity. Beside its name, you see how much is done out of its total.", async ({ page }) => {
      await point(item(page, FIRST_PROGRESS.quantityItem).getByText(/ \/ /));
    }),
    step("Report each item one way, by stage or by quantity. Items you leave empty do not change."),

    chapter("Add photos"),
    step("Under Photos, tap Add photos, and pick the photos you took on site.", async ({ page }) => {
      // The phone's photo of this morning, under the name the phone gave it.
      const photo = await sitePhoto();
      await scrollTo(drawer(page).getByRole("button", { name: "Add photos" }));
      const chooser = page.waitForEvent("filechooser");
      await drawer(page).getByRole("button", { name: "Add photos" }).click();
      await (await chooser).setFiles(photo.file);
      await expect(drawer(page).getByRole("img", { name: photo.name })).toBeVisible();
    }),
    step("The time and the place are read from the photo itself.", async ({ page }) => {
      await point(drawer(page).getByText(/are read from the photo\.$/));
    }),
    step("Tap Save. The update goes into the history, with its photo.", async ({ page }) => {
      await drawer(page).getByRole("button", { name: "Save" }).click();
      await expect(drawer(page)).toBeHidden();
      await expect(page.getByText(/Floor 1$/).first()).toBeVisible();
    }),

    chapter("What moved"),
    step("Achieved has moved, and Latest update shows your name and Floor 1.", async ({ page }) => {
      await scrollTo(page.getByText("Latest update", { exact: true }));
      await point(page.getByText("Latest update", { exact: true }));
    }),
    step("Further down, Progress by location lists your locations. Tap the arrow beside Tower 1 to open its floors.", async ({ page }) => {
      const tower = page.getByRole("group", { name: "Tower 1", exact: true });
      await scrollTo(tower);
      await tower.getByRole("button", { name: "Expand" }).click();
      await expect(floorRow(page)).toBeVisible();
    }),
    step("Floor 1 shows its share done. The dark mark is what was planned by today.", async ({ page }) => {
      await scrollTo(floorRow(page));
      await point(floorRow(page).getByText("Floor 1", { exact: true }));
    }),
    step("Tap Floor 1 to see its updates. Each one keeps who recorded it, when, and its photos.", async ({ page }) => {
      await floorRow(page).click();
      await scrollTo(page.getByText("Updates at Floor 1", { exact: true }));
    }),
    step("The project's Overview, its S-curve and the floor colours all use the same updates, so your manager sees them at once."),
  ],
});
