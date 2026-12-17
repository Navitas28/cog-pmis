/**
 * Help video 4.5, "Import a Primavera or MS Project schedule into a project" (docs/video-series.md, section 4), from
 * walkthrough step 22 (docs/guides/walkthrough/22-schedule-reimport-and-other-formats.md), actions 5 to 8 and the
 * re-import of actions 1 to 3. Customer-worded narration; the guide stays tester-worded. The P6 file is the invented
 * XER of tools/help-videos/import-files.ts for Neelvana Residency, with its dates moved so it starts just before the
 * recording day. Starts on B3 (tools/help-videos/states.ts); the XER is read by the schedule converter.
 */
import { expect } from "@playwright/test";
import { primaveraFile } from "../../tools/help-videos/import-files";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { buildState, fixClock, planShiftDays } from "../../tools/help-videos/states";

/** Opens the schedule import and chooses the P6 file; waits until the converter has read it. */
async function chooseFile(page: import("@playwright/test").Page) {
  const file = await primaveraFile(planShiftDays());
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose file" }).click();
  await (await chooser).setFiles(file);
  await expect(page.getByRole("button", { name: "Check rows" })).toBeVisible({ timeout: 90_000 });
}

defineVideo({
  id: "4.5-primavera-schedule",
  title: "Import a Primavera or MS Project schedule into a project",

  async setup(page) {
    await fixClock(page);
    const id = await buildState("B3");
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto(`/projects/${id}`);
    await expect(page.getByRole("link", { name: "Schedule", exact: true })).toBeVisible();
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Supported files"),
    step("You can bring a schedule from Primavera P6 or MS Project into a project you have already set up. This one has its locations and BOQ, but no schedule yet."),
    step("Open Schedule, and click Import schedule.", async ({ page }) => {
      await page.getByRole("link", { name: "Schedule", exact: true }).click();
      await page.getByRole("button", { name: "Import schedule" }).first().click();
      await expect(page.getByText("Drop your schedule file here")).toBeVisible();
    }),
    step("The import reads Excel, MS Project, Primavera P6 and MPX files. Click Choose file, and pick the XER file exported from P6.", async ({ page }) => {
      await chooseFile(page);
    }),
    step("Its columns are matched for you. The location and the BOQ items come from two activity fields in P6, named Location and BOQ items.", async ({ page }) => {
      await point(page.getByRole("combobox", { name: "Location", exact: true }));
      await point(page.getByRole("combobox", { name: "BOQ items", exact: true }));
    }),
    step("Click Check rows. 18 new rows, and no errors.", async ({ page }) => {
      await page.getByRole("button", { name: "Check rows" }).click();
      await expect(page.getByText("New activities", { exact: true }).first()).toBeVisible();
      await point(page.getByText("New activities", { exact: true }).first());
    }),

    chapter("The file's calendar"),
    step(
      "The file's calendar is not this project's. The P6 file brings its own site calendar, with its own holidays.",
      async ({ page }) => {
        await point(page.getByText("Use the file's calendar for this project"));
      },
      { poster: true },
    ),
    step("Leave Use the file's calendar unticked, to keep your project's calendar. Ticking it replaces the project calendar, holidays included.", async ({ page }) => {
      await point(page.getByRole("checkbox", { name: "Use the file's calendar for this project" }));
    }),
    step("One warning: the terrace waterproofing names BOQ item 5.1, which is not in this project yet. It waits, and links once that item is added.", async ({ page }) => {
      await point(page.getByText(/is not in the project yet/));
    }),
    step("Click Import 18 rows.", async ({ page }) => {
      await page.getByRole("button", { name: "Import 18 rows" }).click();
      await expect(page.getByText(/^Imported: 18 new/)).toBeVisible();
    }),

    chapter("Activity IDs and codes"),
    step("Each WBS node of P6 is now a summary, with its activities under it. Every activity keeps its P6 Activity ID, such as A1010.", async ({ page }) => {
      await scrollTo(page.getByText("Substructure", { exact: true }).first());
      await point(page.getByText("A1010", { exact: true }).first());
    }),
    step("Beside each activity you see the file's activity codes, such as Floor F1. Its links to the BOQ work come from the two fields.", async ({ page }) => {
      await point(page.getByText(/Floor: F1/).first());
    }),

    chapter("Lags"),
    step("Links keep their type and their lag. The PCC starts 2 working days after the excavation starts, as it does in P6.", async ({ page }) => {
      await point(page.getByText("After A1010SS+2d"));
    }),
    step("Click PCC below footings. The detail shows the Activity ID and the Unique ID from the file, and the BOQ work it is linked to.", async ({ page }) => {
      await page.getByRole("button", { name: "Details of PCC below footings" }).click();
      await expect(page.getByRole("dialog").getByText("Activity ID", { exact: true })).toBeVisible();
      await point(page.getByRole("dialog").getByText("Activity ID", { exact: true }));
    }),

    chapter("Importing again"),
    step("When your planner sends an updated file, import it the same way. Close the detail, click Import schedule, and choose the file again.", async ({ page }) => {
      await page.getByRole("dialog").getByRole("button", { name: "Close" }).first().click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.getByRole("button", { name: "Import schedule" }).first().click();
      await chooseFile(page);
    }),
    step("Click Check rows. Activities are matched by their Activity IDs, so nothing is added twice.", async ({ page }) => {
      await page.getByRole("button", { name: "Check rows" }).click();
      await expect(page.getByRole("button", { name: "Nothing to import" })).toBeVisible();
    }),
    step("This file has not changed, so every row reads No change, and there is nothing to import. Changed dates would show as updates.", async ({ page }) => {
      await point(page.getByText("No change", { exact: true }).first());
    }),
    step("Nothing is ever written back to your P6 or MS Project file. Your schedule is ready to freeze as the baseline, as video 3.7 shows."),
  ],
});
