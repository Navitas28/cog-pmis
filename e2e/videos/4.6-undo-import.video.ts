/**
 * Help video 4.6, "Undo an import" (docs/video-series.md, section 4), from walkthrough steps 05 (actions 9 and 10)
 * and 24 (actions 5 to 9). Customer-worded narration; the guides stay tester-worded. Starts on B2
 * (tools/help-videos/states.ts), the BOQ of Neelvana Residency just imported, and, in the same company, two projects
 * made from the invented MS Project file (tools/help-videos/states-import.ts), as if it had been imported twice by
 * mistake: in the first a rate was typed since, so its undo is refused; the second is untouched, and is undone.
 */
import { expect, type Page } from "@playwright/test";
import { TAMARIND } from "../../tools/help-videos/import-files";
import { chapter, defineVideo, point, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { apiAs, boqOf, buildState, ok } from "../../tools/help-videos/states";
import { importProject } from "../../tools/help-videos/states-import";

const SECOND = { code: "TG-02", name: TAMARIND.name };
const imports = (page: Page) => page.getByRole("table", { name: "Project imports" });
const importRow = (page: Page, code: string) => imports(page).getByRole("row", { name: new RegExp(`^${code} `) });

defineVideo({
  id: "4.6-undo-import",
  title: "Undo an import",

  async setup(page) {
    const id = await buildState("B2");
    // The same programme imported twice; a rate typed since in the first one's BOQ.
    const api = await apiAs(PEOPLE.projectManager);
    try {
      const first = await importProject(api, TAMARIND);
      const item = (await boqOf(api, first.projectId)).find((i) => i.code === "2.3")!;
      await ok(await api.patch(`/api/v1/projects/${first.projectId}/boq/items/${item.id}`, { data: { rate: 8650 } }), "Typing a rate");
      await importProject(api, SECOND);
    } finally {
      await api.dispose();
    }
    // The Import log says how long ago each file came in: the page clock stops now, so the imports just made read
    // "Just now" on any recording day and at any hour.
    await page.clock.setFixedTime(new Date());
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto(`/projects/${id}/boq`);
    await expect(page.getByRole("gridcell", { name: "1.1.a", exact: true })).toBeVisible();
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("The Import log"),
    step("Every import is kept in the Import log: the file, who imported it, and what it changed. A wrong import can be undone from there."),
    step("On the BOQ, open the Excel menu, and click Import log.", async ({ page }) => {
      await page.getByRole("button", { name: "Excel", exact: true }).click();
      await page.getByRole("menuitem", { name: "Import log" }).click();
      await expect(page.getByRole("table", { name: "Imports" })).toBeVisible();
    }),
    step("Here is the BOQ you imported: Imported, with 17 new rows and one left as it was.", async ({ page }) => {
      await point(page.getByRole("table", { name: "Imports" }).getByText("17 new, 1 unchanged"));
    }),

    chapter("Undo a BOQ import"),
    step("Say it was the wrong revision of the file. Click Revert on its row.", async ({ page }) => {
      await page.getByRole("table", { name: "Imports" }).getByRole("button", { name: "Revert" }).first().click();
      await expect(page.getByRole("dialog", { name: "Revert this import?" })).toBeVisible();
    }),
    step(
      "The dialog says what an undo does before anything changes: the items the import added are removed.",
      async ({ page }) => {
        await point(page.getByRole("dialog", { name: "Revert this import?" }).getByRole("heading", { name: "Revert this import?" }));
      },
      { poster: true },
    ),
    step("Click Revert import.", async ({ page }) => {
      await page.getByRole("dialog", { name: "Revert this import?" }).getByRole("button", { name: "Revert import" }).click();
      await expect(page.getByText(/reverted: 17 removed/)).toBeVisible();
    }),
    step("The import now reads Reverted, and the BOQ is empty again. Import the right file the same way, as in video 3.3.", async ({ page }) => {
      await point(page.getByRole("table", { name: "Imports" }).getByText("Reverted", { exact: true }).first());
    }),

    chapter("When undo is refused"),
    step("A project made from a schedule file is undone as a whole. Open the Portfolio, and click New project.", async ({ page }) => {
      await page.getByRole("link", { name: "Portfolio", exact: true }).click();
      await page.getByRole("button", { name: "New project" }).click();
      await expect(imports(page)).toBeVisible();
    }),
    step("Below, Projects from schedule files lists each one. Here, the same programme was imported twice by mistake, as TG-01 and TG-02.", async ({ page }) => {
      await imports(page).scrollIntoViewIfNeeded();
      await point(importRow(page, TAMARIND.code).getByText(TAMARIND.code).first());
    }),
    step("Since the first import, someone typed a rate in TG-01's BOQ. Click Revert on its row, then Revert import.", async ({ page }) => {
      await importRow(page, TAMARIND.code).getByRole("button", { name: "Revert" }).click();
      await page.getByRole("dialog", { name: "Revert this import?" }).getByRole("button", { name: "Revert import" }).click();
      await expect(page.getByRole("dialog", { name: "Revert this import?" }).getByRole("alert")).toBeVisible();
    }),
    step("The undo is refused, and says why: item 2.3 was changed after it. An undo never removes work done since. Close the dialog.", async ({ page }) => {
      const dialog = page.getByRole("dialog", { name: "Revert this import?" });
      await point(dialog.getByRole("alert"));
      await dialog.getByRole("button", { name: "Close" }).last().click();
      await expect(dialog).toHaveCount(0);
    }),

    chapter("Undo a whole project import"),
    step("TG-02 is untouched. Click Revert on its row.", async ({ page }) => {
      await importRow(page, SECOND.code).getByRole("button", { name: "Revert" }).click();
      await expect(page.getByRole("dialog", { name: "Revert this import?" })).toBeVisible();
    }),
    step("The dialog says the project will be archived, and the locations, BOQ items, activities and baseline it made are removed.", async ({ page }) => {
      await point(page.getByRole("dialog", { name: "Revert this import?" }).getByRole("heading", { name: "Revert this import?" }));
    }),
    step("Click Revert import.", async ({ page }) => {
      await page.getByRole("dialog", { name: "Revert this import?" }).getByRole("button", { name: "Revert import" }).click();
      await expect(page.getByText(`The project ${SECOND.code} is archived.`)).toBeVisible();
    }),
    step("The import reads Reverted. The archived project leaves the Portfolio, and its code stays reserved, so links to it still explain what happened.", async ({ page }) => {
      await expect(importRow(page, SECOND.code)).toContainText("Reverted");
      await point(importRow(page, SECOND.code).getByText("Reverted"));
    }),
  ],
});
