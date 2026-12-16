/**
 * Help video 3.6, "Import your schedule and link it to the BOQ" (docs/video-series.md, section 4), from walkthrough
 * step 07 (docs/guides/walkthrough/07-schedule-import.md), actions 1 to 8. Customer-worded narration; the guide stays
 * tester-worded. Starts from B3 and ends on B4 (tools/help-videos/states.ts). The file is the invented sample
 * programme of docs/guides/files, under a customer-looking name, with its dates moved so it starts just before the
 * recording day; the narration reads no date and no count of days.
 */
import { expect } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { buildState, fixClock, scheduleFile } from "../../tools/help-videos/states";

const ACTIVITY = "Floor 1 structure";

defineVideo({
  id: "3.6-import-schedule",
  title: "Import your schedule and link it to the BOQ",

  async setup(page) {
    await fixClock(page);
    const id = await buildState("B3");
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto(`/projects/${id}`);
    await expect(page.getByRole("link", { name: "Schedule", exact: true })).toBeVisible();
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Import the schedule"),
    step("Your schedule lists the activities of the job, with their dates and the links between them. You bring it in from the file your planner already keeps."),
    step("Click Schedule in the project menu. It is empty, so click Import schedule.", async ({ page }) => {
      await page.getByRole("link", { name: "Schedule", exact: true }).click();
      await expect(page.getByText("No schedule yet")).toBeVisible();
      await page.getByRole("button", { name: "Import schedule" }).first().click();
      await expect(page.getByText("Drop your schedule file here")).toBeVisible();
    }),
    step("The import reads Excel, MS Project, Primavera P6 and MPX files. This programme is in Excel. Click Choose file, and pick it.", async ({ page }) => {
      const file = await scheduleFile();
      const chooser = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: "Choose file" }).click();
      await (await chooser).setFiles(file);
      await expect(page.getByRole("combobox", { name: "WBS", exact: true })).toBeVisible();
    }),

    chapter("Check and import"),
    step("The import finds the column headings by itself, and matches each one: the WBS code, the activity, its planned start and finish, and its predecessors.", async ({ page }) => {
      await point(page.getByRole("combobox", { name: "WBS", exact: true }));
      await point(page.getByRole("combobox", { name: "Predecessors", exact: true }));
    }),
    step("Two more columns link each activity to its work: the location, and the BOQ items it covers.", async ({ page }) => {
      await point(page.getByRole("combobox", { name: "Location", exact: true }));
      await point(page.getByRole("combobox", { name: "BOQ items", exact: true }));
    }),
    step(
      "Nothing is saved yet. Click Check rows.",
      async ({ page }) => {
        await page.getByRole("button", { name: "Check rows" }).click();
        await expect(page.getByText("Every row can be imported")).toBeVisible();
      },
      { poster: true },
    ),
    step("21 new activities, and no errors. Click Import 21 rows.", async ({ page }) => {
      await point(page.getByText("New activities", { exact: true }).first());
      await page.getByRole("button", { name: "Import 21 rows" }).click();
      await expect(page.getByText(/^Imported: 21 new/)).toBeVisible();
    }),

    chapter("Read an activity"),
    step("The tiles count 17 activities, plus 4 summaries, which are the group headings of your WBS. All 17 are linked to BOQ work.", async ({ page }) => {
      await point(page.getByText("linked to BOQ work"));
    }),
    step("Below, each activity shows its dates, a bar on the timeline, how late it is, and how much is done against plan.", async ({ page }) => {
      await scrollTo(page.getByRole("row", { name: ACTIVITY, exact: true }));
    }),
    step("Click a name to see the detail.", async ({ page }) => {
      await page.getByRole("button", { name: `Details of ${ACTIVITY}` }).click();
      await expect(page.getByRole("dialog").getByText("Linked BOQ work")).toBeVisible();
    }),
    step("You see the planned dates and the predecessors. Linked BOQ work shows the location and the items from your file: the RCC and the steel at Floor 1.", async ({ page }) => {
      await point(page.getByRole("dialog").getByText("Predecessors", { exact: true }));
      await point(page.getByRole("dialog").getByText("Linked BOQ work", { exact: true }));
    }),

    chapter("Link work"),
    step("You can change the links of any activity. Close the detail, and click 2 linked on the same row.", async ({ page }) => {
      await page.getByRole("dialog").getByRole("button", { name: "Close" }).first().click();
      await page.getByRole("button", { name: `Link work to ${ACTIVITY}` }).click();
      await expect(page.getByRole("dialog")).toContainText(`Link work to ${ACTIVITY}`);
    }),
    step("Each line is one BOQ item at one location. Tick the work this activity covers, and click Save links.", async ({ page }) => {
      await point(page.getByRole("dialog").getByRole("checkbox", { checked: true }).first());
    }),
    step("Here the links from the file are right, so click Cancel.", async ({ page }) => {
      await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }),
    step("A new revision of the file can be imported the same way. Activities are matched by their WBS code, so nothing is added twice."),
    step("Delay is measured against a baseline, a frozen copy of this plan. Video 3.7 shows how to freeze it.", async ({ page }) => {
      await scrollTo(page.getByText("Not frozen", { exact: true }));
      await point(page.getByText("Not frozen", { exact: true }));
    }),
  ],
});
