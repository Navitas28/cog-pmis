/**
 * Help video 9.3, "The floor panel - check and act on one floor" (docs/video-series.md, section 4), from walkthrough
 * steps 29 and 30, with one line from step 37 on roles. The project manager selects Floor 10 of Tower 2 in the rich
 * sample company's building, which is behind plan and not started, reads its tiles and tabs, records the column
 * reinforcement from the panel, then comments on the floor and turns the comment into a task.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, step } from "../../tools/help-videos/recorder";
import { createRichCompany, PEOPLE, RICH, signInOffCamera } from "../../tools/help-videos/sample-company";
import { restOnTile, sceneAtRest, sceneCanvas, spaceBrowser, waitForScene } from "../../tools/help-videos/space";

spaceBrowser();

const TOWER = "Tower 2";
const FLOOR = "Floor 10";

const panel = (page: Page) => page.getByRole("complementary", { name: "Selected location" });
const tile = (page: Page, label: string) => panel(page).getByRole("region", { name: "Figures" }).getByRole("term").filter({ hasText: new RegExp(`^\\s*${label}\\s*$`) });
/** A tile's value line. */
const tileValue = (page: Page, label: string) => tile(page, label).locator("xpath=following-sibling::dd[1]");
/** The progress drawer; it is found by its title text. */
const drawer = (page: Page) => page.getByRole("dialog").filter({ hasText: "Record progress update" });
const tab = (page: Page, name: RegExp) => panel(page).getByRole("tablist", { name: "Sections" }).getByRole("tab", { name });

/** The floor's label in the scene: there is a Floor 10 in each tower, so it is found by the floor's id. */
async function floorLabel(page: Page) {
  const projectId = /\/projects\/([^/]+)/.exec(page.url())![1]!;
  const model = (await (await page.request.get(`/api/v1/projects/${projectId}/space`)).json()) as { nodes: { id: string; parentId: string | null; name: string }[] };
  const tower = model.nodes.find((n) => n.name === TOWER)!;
  const floor = model.nodes.find((n) => n.name === FLOOR && n.parentId === tower.id)!;
  return sceneCanvas(page).locator(`[data-node-id="${floor.id}"] button`);
}

defineVideo({
  id: "9.3-floor-panel",
  title: "The floor panel - check and act on one floor",

  async setup(page) {
    // The page clock is not fixed: the comment made on camera says when it was posted ("just now"), from the real time.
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
    chapter("Select a floor"),
    step("This video shows the floor panel of the 3D view: one floor's figures, and what you can do from there. See video 9.2 first."),
    step("Click a floor, or its label, once. Here, Floor 10 of Tower 2, whose amber dot says it is behind plan.", async ({ page }) => {
      await (await floorLabel(page)).click();
      await expect(panel(page).getByRole("heading", { level: 2 })).toHaveText(FLOOR);
      await sceneAtRest(page);
    }),
    step("After a short pause, the floor glows, and its panel slides in from the right.", async ({ page }) => {
      await point(panel(page).getByRole("heading", { level: 2 }));
    }),
    step("The path at the top left shows where the floor is: in Tower 2, in Building 1, on your site.", async ({ page }) => {
      await point(page.getByRole("navigation", { name: "Location path" }).getByText(TOWER, { exact: true }));
    }),

    chapter("The four tiles"),
    step("The four tiles read this floor. Reported is the work done, weighted by value. Here, nothing is done yet.", async ({ page }) => {
      await restOnTile(page, tile(page, "Reported"));
    }),
    step("Planned is what the baseline plans by today. Variance is the gap between the two, in percentage points: this floor is far behind plan.", async ({ page }) => {
      await restOnTile(page, tile(page, "Planned"));
      await restOnTile(page, tile(page, "Variance"));
    }),
    step("AI estimate is what Photon, the camera AI, estimated from site photos. This floor has no estimate yet.", async ({ page }) => {
      await restOnTile(page, tile(page, "AI estimate"));
    }),
    step("The bar below draws the same: the work reported, and a marker where the plan is.", async ({ page }) => {
      await point(panel(page).getByText("Planned", { exact: true }).last());
    }),

    chapter("The tabs"),
    step("The Progress tab holds the value: the value of the floor's work, what is done, and what is still to do.", async ({ page }) => {
      await point(panel(page).getByText("Value of the work", { exact: true }));
    }),
    step("BOQ lists the items assigned to this floor, with their quantities and amounts.", async ({ page }) => {
      await tab(page, /^BOQ/).click();
      await expect(tab(page, /^BOQ/)).toHaveAttribute("aria-selected", "true");
    }),
    step("Schedule lists the activities linked to the floor, with their dates and any delay.", async ({ page }) => {
      await tab(page, /^Schedule/).click();
      await expect(tab(page, /^Schedule/)).toHaveAttribute("aria-selected", "true");
    }),
    step("Photon lists the open AI observations, and Tasks the floor's tasks, recovery actions and comments.", async ({ page }) => {
      await tab(page, /^Photon/).click();
      await tab(page, /^Tasks/).click();
      await expect(tab(page, /^Tasks/)).toHaveAttribute("aria-selected", "true");
    }),
    step("These are the same figures as on the BOQ, Schedule and Progress pages, for one floor. Each role sees here only what it may see there.", async ({ page }) => {
      await tab(page, /^Progress/).click();
    }),

    chapter("Record progress here"),
    step("On this floor, the steel for the columns is tied. Click Record progress, at the bottom of the panel.", async ({ page }) => {
      await panel(page).getByRole("button", { name: "Record progress" }).click();
      await expect(drawer(page)).toBeVisible();
    }),
    step("The usual drawer opens, with the floor already filled in.", async ({ page }) => {
      await point(drawer(page).getByLabel("Location"));
    }),
    step("For the columns item, choose the stage reached: Reinforcement, which counts for half of the item.", async ({ page }) => {
      const item = drawer(page).getByRole("listitem", { name: /^2\.3 / });
      await item.scrollIntoViewIfNeeded();
      await item.getByLabel("Stage reached").selectOption({ label: "Reinforcement (50%)" });
      await point(item.getByLabel("Stage reached"));
    }),
    step("Click Save. The update is added to the history; nothing is overwritten.", async ({ page }) => {
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText(/Progress update saved/)).toBeVisible();
    }),
    step(
      "The floor's colour, its label and the panel's figures change in place, without reloading the page.",
      async ({ page }) => {
        await expect(tileValue(page, "Reported")).not.toHaveText("0.0%");
        await sceneAtRest(page);
        await restOnTile(page, tile(page, "Reported"));
      },
      { poster: true },
    ),

    chapter("Comment and task"),
    step("To talk about this floor with your team, click Comment.", async ({ page }) => {
      await panel(page).getByRole("button", { name: /^Comment/ }).click();
      await expect(page.getByRole("textbox", { name: "Write a comment" })).toBeVisible();
    }),
    step("Write your comment. To tell someone, mention them with the at sign. Then click Post comment.", async ({ page }) => {
      const box = page.getByRole("textbox", { name: "Write a comment" });
      await box.click();
      await box.pressSequentially("Column steel is tied. We need two more carpenters for the shuttering to catch up with the plan.", { delay: 15 });
      await page.getByRole("button", { name: "Post comment" }).click();
      await expect(page.getByRole("button", { name: "Make task" })).toBeVisible();
    }),
    step("Someone must act on it, so under the comment, click Make task.", async ({ page }) => {
      await page.getByRole("button", { name: "Make task" }).click();
      await expect(page.getByRole("dialog", { name: "Make a task" })).toBeVisible();
    }),
    step("Give it a short title, and click Create task. The task is on this floor, linked to the comment.", async ({ page }) => {
      const dialog = page.getByRole("dialog", { name: "Make a task" });
      const title = dialog.getByLabel("Title");
      await title.click();
      await title.fill("");
      await title.pressSequentially("Two more carpenters for Floor 10", { delay: 45 });
      await page.getByRole("button", { name: "Create task" }).click();
      await expect(page.getByRole("link", { name: /from this comment: open/ })).toBeVisible();
    }),
    step("Close the comments. The Task button, beside Comment, adds a task to the floor directly.", async ({ page }) => {
      await page.getByRole("button", { name: "Close", exact: true }).click();
      await point(panel(page).getByRole("button", { name: /^Task/ }));
    }),
    step("The Tasks tab now counts the open task. The task and the comment also show on the Tasks page, and under Locations.", async ({ page }) => {
      await point(tab(page, /^Tasks/));
    }),
  ],
});
