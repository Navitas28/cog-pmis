/**
 * Help video 3.3, "Import your BOQ from Excel" (docs/video-series.md, section 4), from walkthrough step 05
 * (docs/guides/walkthrough/05-boq-import.md). Customer-worded narration, next to the actions it narrates; the guide
 * stays tester-worded. The title card's promise and the end card's next video come from docs/guides/videos.json.
 * The guide's revert is only pointed at in the last line: it is a recovery task, and showing it would end the video
 * on an empty BOQ.
 */
import { expect } from "@playwright/test";
import { copyFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chapter, defineVideo, point, scrollRight, scrollTo, step } from "../../tools/help-videos/recorder";
import { createCompany, PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { SAMPLES } from "../helpers";

defineVideo({
  id: "3.3-import-boq",
  title: "Import your BOQ from Excel",

  async setup(page) {
    // Dates on screen read the same on every render.
    await page.clock.setFixedTime(new Date("2026-12-16T10:30:00+05:30"));
    createCompany();
    await signInOffCamera(page, PEOPLE.projectManager);
    // A fresh, empty building project for the sample customer, as the project manager makes it.
    const res = await page.request.post("/api/v1/projects", {
      data: { code: "NR-T1", name: "Neelvana Residency", vertical: "building", newCustomerName: PEOPLE.customer, city: "Pune", startDate: "2026-11-02", endDate: "2028-03-31" },
    });
    expect(res.ok(), await res.text()).toBe(true);
    const { id } = (await res.json()) as { id: string };
    await page.goto(`/projects/${id}`);
    await expect(page.getByRole("link", { name: "BOQ", exact: true })).toBeVisible();
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Open the BOQ"),
    step("Your BOQ, the bill of quantities, lists the work of a project, with each item's quantity and rate. You can bring it in from the Excel file you already have."),
    step("In your project, click BOQ in the project menu.", async ({ page }) => {
      await page.getByRole("link", { name: "BOQ", exact: true }).click();
      await expect(page.getByText("No BOQ yet")).toBeVisible();
    }),

    chapter("Choose your file"),
    step("This project has no BOQ yet. Click Import Excel.", async ({ page }) => {
      await page.getByRole("button", { name: "Import Excel" }).first().click();
      await expect(page.getByText("Drop your Excel file here")).toBeVisible();
    }),
    step("Your file can keep its own layout, so there is nothing to retype. Click Choose file, and pick your BOQ.", async ({ page }) => {
      // The sample file under a name a customer would give it.
      const file = path.join(await mkdtemp(path.join(tmpdir(), "help-video-")), "Neelvana Residency BOQ Rev 2.xlsx");
      await copyFile(path.join(SAMPLES, "sample-building-boq.xlsx"), file);
      const chooser = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: "Choose file" }).click();
      await (await chooser).setFiles(file);
      await expect(page.getByLabel("Header row")).toHaveValue("3");
    }),

    chapter("Match the columns"),
    step("This file has a title and a blank row above its column headings. The import finds the headings by itself, on row 4.", async ({ page }) => {
      await point(page.getByLabel("Header row"));
    }),
    step("Each column is matched by its heading. The item code comes from Item No., and the item name from Description of Item.", async ({ page }) => {
      await point(page.getByRole("combobox", { name: "Code", exact: true }));
      await point(page.getByRole("combobox", { name: "BOQ item", exact: true }));
    }),
    step("Below, you see the first rows of your file as they will be read. If a column is matched wrongly, pick the right one here.", async ({ page }) => {
      await scrollTo(page.getByText("First rows of the file", { exact: true }));
    }),

    chapter("Check the rows"),
    step(
      "Nothing is saved yet. Click Check rows to check every row first.",
      async ({ page }) => {
        await page.getByRole("button", { name: "Check rows" }).click();
        await expect(page.getByText("Every row can be imported")).toBeVisible();
      },
      // The poster, for the thumbnail: the check's tiles, with the pointer away from them.
      { poster: true },
    ),
    step(
      "The tiles count what will happen: 17 new lines, which are 12 work items and their 5 group headings. No updates, one row left as it is, and no errors.",
      async ({ page }) => {
        await point(page.getByText("New BOQ items", { exact: true }).first());
      },
    ),
    step("The note says some items have no category yet. A category, such as Structure or Finishes, decides the stages you report progress by.", async ({ page }) => {
      await point(page.getByRole("note", { name: "Warnings" }));
    }),
    step("Without one, an item reports Started and Completed, and you can set its category later."),
    step("Click No change to see the row left as it is. Row 12 is the earthwork subtotal. It is left out on purpose, so your BOQ value is never counted twice.", async ({ page }) => {
      await page.getByRole("tab", { name: /^No change/ }).click();
      await expect(page.getByRole("row", { name: "Row 12" })).toContainText("Sub Total - Earthwork");
      await point(page.getByRole("row", { name: "Row 12" }).getByText("Left out"));
    }),

    chapter("Import and review"),
    step("Everything looks right. Click Import 17 rows.", async ({ page }) => {
      await page.getByRole("button", { name: "Import 17 rows" }).click();
      await expect(page.getByText(/^Imported: 17 new, 0 updated, 1 unchanged\./)).toBeVisible();
    }),
    step("Your BOQ is ready. Every item keeps your code. Lines lettered a, b and c under an item become its sub-items, like 1.1.a.", async ({ page }) => {
      await point(page.getByRole("gridcell", { name: "1.1.a", exact: true }));
    }),
    step("The tiles show the total value, ₹3.84 Cr, over 12 items in 5 groups.", async ({ page }) => {
      await point(page.getByText("BOQ value", { exact: true }).first());
    }),
    step("Scroll right to see each item's amount and status. Every item starts as a draft.", async ({ page }) => {
      await point(page.getByRole("gridcell", { name: "Ordinary soil", exact: true }));
      await scrollRight(page.locator(".ag-grid-viewport"));
      // The rows moved under the pointer: point at what the line ends on, so the pointer covers no amount.
      await point(page.getByRole("gridcell", { name: "Draft" }).nth(2));
    }),
    step("You can change it freely until the BOQ is approved. After that, changes go through a variation."),
    step("Made a mistake? Every import is kept in the Import log, in the Excel menu, and you can undo it from there.", async ({ page }) => {
      await page.getByRole("button", { name: "Excel", exact: true }).click();
      await point(page.getByRole("menuitem", { name: "Import log" }));
    }),
  ],
});
