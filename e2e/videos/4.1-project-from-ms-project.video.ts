/**
 * Help video 4.1, "Create a project from your MS Project file" (docs/video-series.md, section 4), from walkthrough
 * step 18 (docs/guides/walkthrough/18-new-project-from-a-schedule-file.md), actions 1 to 8. Customer-worded narration;
 * the guide stays tester-worded. The guide's file is a real customer's and can never be shown, so the video uses the
 * invented MS Project file of tools/help-videos/import-files.ts (MS Project XML, which the narration calls "your MS
 * Project file"), with its dates moved so it starts just before the recording day. Ends on M1
 * (tools/help-videos/states-import.ts).
 */
import { expect, type Locator } from "@playwright/test";
import { msProjectFile, TAMARIND } from "../../tools/help-videos/import-files";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { createCompany, PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { fixClock } from "../../tools/help-videos/states";
import { programmeShiftDays } from "../../tools/help-videos/states-import";

/** Types into a field the way a person does, a key at a time. */
async function type(field: Locator, text: string) {
  await field.click();
  await field.pressSequentially(text, { delay: 55 });
}

defineVideo({
  id: "4.1-project-from-ms-project",
  title: "Create a project from your MS Project file",

  async setup(page) {
    await fixClock(page);
    createCompany();
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto("/");
    await expect(page.getByRole("button", { name: "New project" })).toBeVisible();
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Upload the file"),
    step("If your plan is already in MS Project, you can create the whole project from that file. Its lines become the locations, the draft BOQ items and the activities."),
    step("On the Portfolio, click New project, and choose Building.", async ({ page }) => {
      await page.getByRole("button", { name: "New project" }).click();
      await page.getByRole("button", { name: /^Building/ }).click();
      await expect(page.getByText("2. Details")).toBeVisible();
    }),
    step("Under Details, choose Create from a schedule file.", async ({ page }) => {
      await page.getByRole("tab", { name: "Create from a schedule file" }).click();
      await expect(page.getByText("Drop the schedule file here")).toBeVisible();
    }),
    step("Click Choose file, and pick your MS Project file. A Primavera P6 file works the same way.", async ({ page }) => {
      const file = await msProjectFile(programmeShiftDays());
      const chooser = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: "Choose file" }).click();
      await (await chooser).setFiles(file);
      await expect(page.getByText(TAMARIND.scheduleFileName, { exact: true })).toBeVisible();
    }),
    step("Type the project name and a short code. You can leave the customer and the dates. The dates come from the file.", async ({ page }) => {
      await type(page.getByLabel("Project name"), TAMARIND.name);
      await type(page.getByLabel("Project code"), TAMARIND.code);
    }),
    step("Click Upload and check. Nothing is created yet.", async ({ page }) => {
      await page.getByRole("button", { name: "Upload and check" }).click();
      await expect(page.getByRole("heading", { name: "Outline levels" })).toBeVisible({ timeout: 60_000 });
    }),

    chapter("What each outline level is"),
    step("Your file is a tree of lines. A line's outline level is how far it is indented: level 1 at the left, level 2 under it, and so on.", async ({ page }) => {
      await point(page.getByRole("table", { name: "Outline levels" }).getByRole("columnheader", { name: "Level" }));
    }),
    step("The import suggests what each level stands for. Level 1 lines are BOQ groups, such as EARTHWORK and CONCRETE.", async ({ page }) => {
      await point(page.getByLabel("Level 1 stands for"));
    }),
    step(
      "Level 2 lines are BOQ items, such as Excavation for foundations. Levels 3 and 4 name places: the towers, and their floors.",
      async ({ page }) => {
        await point(page.getByLabel("Level 2 stands for"));
        await point(page.getByLabel("Level 4 stands for"));
      },
      { poster: true },
    ),
    step("If a suggestion is wrong, choose another role under Stands for. Every line is still imported as an activity."),
    step("The tiles count what you get: 12 locations, of which 2 are added to complete the tree, 13 draft BOQ items, and 65 activities.", async ({ page }) => {
      await point(page.getByText("2 added to complete the tree"));
      await point(page.getByText(/^\d+ links, \d+ to link to work$/));
    }),
    step("Below, the Outline shows each line of your file with the role it gets. Open a branch to check it.", async ({ page }) => {
      const tree = page.getByRole("tree", { name: "Outline" });
      await scrollTo(tree);
      const concrete = tree.getByRole("treeitem", { name: "2 CONCRETE" });
      const expand = concrete.getByRole("button", { name: "Expand" }).first();
      if (await expand.isVisible()) await expand.click();
      await point(concrete.getByRole("treeitem", { name: "2.3 RCC M25 columns" }).first());
    }),

    chapter("Issues to check"),
    step("Click Preview.", async ({ page }) => {
      await page.getByRole("button", { name: "Preview" }).last().click();
      await expect(page.getByRole("tree", { name: "Locations" })).toBeVisible();
    }),
    step("Issues found says what the import noticed in your file, and what it did about it. Your file is never changed.", async ({ page }) => {
      await point(page.getByText("Issues found", { exact: true }));
    }),
    step("One floor is spelt Secnd floor. It is placed at Second floor, because that floor is in the tree. Correct it in your file when you can.", async ({ page }) => {
      await point(page.getByRole("region", { name: "Possible typos" }).getByText(/may be a misspelling/));
    }),
    step("The painting lines name a range of floors. Each is placed at the lowest floor of the range.", async ({ page }) => {
      await point(page.getByRole("region", { name: "Ranges" }).getByText(/names more than one floor/));
    }),

    chapter("Preview"),
    step("Locations to create shows the tree. The site and the building are added for you, then each tower with its floors.", async ({ page }) => {
      await point(page.getByRole("tree", { name: "Locations" }).getByText("Added").first());
      await point(page.getByRole("treeitem", { name: "Tower A" }).getByText("Tower A", { exact: true }));
    }),
    step("Draft BOQ items take their codes from the outline. Their unit, quantity and rate stay empty until you import the contract BOQ.", async ({ page }) => {
      await scrollTo(page.getByRole("table", { name: "Draft BOQ items" }));
    }),
    step("What the import assumes lists what was read from the file or decided for you. Check it before you create.", async ({ page }) => {
      await scrollTo(page.getByText("What the import assumes", { exact: true }));
      await point(page.getByText("What the import assumes", { exact: true }));
    }),

    chapter("Create"),
    step("Everything looks right. Click Create project.", async ({ page }) => {
      await page.getByRole("button", { name: "Create project" }).click();
      await expect(page.getByRole("heading", { name: TAMARIND.name, exact: true })).toBeVisible({ timeout: 90_000 });
    }),
    step("Your project is created and opens on its home. The locations, the draft BOQ and the schedule are all in place.", async ({ page }) => {
      await expect(page.getByRole("heading", { name: "Project setup" })).toBeVisible();
    }),
    step("The Project setup card lists what your file did not have, such as rates and the customer. Video 4.2 shows how to fill it in.", async ({ page }) => {
      await point(page.getByRole("heading", { name: "Project setup" }));
    }),
  ],
});
