/**
 * Help video 4.3, "Import the contract BOQ and pair it with the draft items" (docs/video-series.md, section 4), from
 * walkthrough step 20 (docs/guides/walkthrough/20-boq-import-with-pairing.md), actions 1 to 9. Customer-worded
 * narration; the guide stays tester-worded. The guide's contract BOQ is a real customer's and can never be shown, so
 * the video imports the invented contract BOQ of tools/help-videos/import-files.ts. Starts on M1 with the customer set
 * and ends on M2 (tools/help-videos/states-import.ts).
 */
import { expect } from "@playwright/test";
import { contractBoqFile } from "../../tools/help-videos/import-files";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { fixClock } from "../../tools/help-videos/states";
import { buildImportState } from "../../tools/help-videos/states-import";

defineVideo({
  id: "4.3-boq-pairing",
  title: "Import the contract BOQ and pair it with the draft items",

  async setup(page) {
    await fixClock(page);
    const { projectId } = await buildImportState("M1c");
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto(`/projects/${projectId}/boq`);
    await expect(page.getByRole("gridcell", { name: "2.3", exact: true })).toBeVisible();
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Why pairing"),
    step("Your project came from MS Project, so its draft BOQ items carry the schedule's outline numbers, and the activities are linked to them.", async ({ page }) => {
      await point(page.getByRole("gridcell", { name: "2.3", exact: true }));
    }),
    step("Your contract BOQ numbers the same work its own way. Pairing matches each row of the contract with its draft item, so the links are kept."),
    step("Open the Excel menu, and click Import BOQ items.", async ({ page }) => {
      await page.getByRole("button", { name: "Excel", exact: true }).click();
      await page.getByRole("menuitem", { name: "Import BOQ items" }).click();
      await expect(page.getByRole("button", { name: "Choose file" })).toBeVisible();
    }),
    step("Click Choose file, and pick your contract BOQ.", async ({ page }) => {
      const file = await contractBoqFile();
      const chooser = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: "Choose file" }).click();
      await (await chooser).setFiles(file);
      await expect(page.getByRole("button", { name: "Check rows" })).toBeVisible();
    }),
    step("The columns are matched by their headings, as in any BOQ import. Click Check rows.", async ({ page }) => {
      await page.getByRole("button", { name: "Check rows" }).click();
      await expect(page.getByRole("region", { name: "Pair rows with draft BOQ items" })).toBeVisible();
    }),

    chapter("Proposed pairs"),
    step("13 draft BOQ items have codes the file does not use. The import proposes a row of your file for most of them, by name.", async ({ page }) => {
      const panel = page.getByRole("region", { name: "Pair rows with draft BOQ items" });
      await scrollTo(panel);
      await point(panel.getByText(/have codes the file does not use/));
    }),
    step("A paired item keeps its code and name, and takes the row's unit, quantity and rate. Click Review pairs.", async ({ page }) => {
      const panel = page.getByRole("region", { name: "Pair rows with draft BOQ items" });
      await panel.getByRole("button", { name: "Review pairs" }).click();
      await expect(panel.getByRole("table", { name: "Pairs" })).toBeVisible();
    }),
    step(
      "Each line is one draft item, with the row proposed for it. Match says how alike their names are, and Why says what matched.",
      async ({ page }) => {
        const pairs = page.getByRole("table", { name: "Pairs" });
        await scrollTo(pairs.getByRole("row", { name: "1.1" }));
        await point(pairs.getByRole("columnheader", { name: "Why" }));
      },
      { poster: true },
    ),
    step("Groups are paired first. An item is then paired only with a row under the paired group, so the trees stay in step.", async ({ page }) => {
      await point(page.getByRole("table", { name: "Pairs" }).getByRole("row", { name: "2.3" }).getByText(/Parents paired/));
    }),

    chapter("Ties you choose"),
    step("Brick masonry is a tie. Two rows match it equally well: the 230 millimetre walls, and the 115 millimetre walls.", async ({ page }) => {
      const row = page.getByRole("table", { name: "Pairs" }).getByRole("row", { name: "3.1" });
      await scrollTo(row);
      await point(row.getByText("Tie", { exact: true }));
    }),
    step("A tie is never guessed. Choose the row yourself. This draft is the 230 millimetre masonry.", async ({ page }) => {
      const select = page.getByRole("table", { name: "Pairs" }).getByLabel("Row for 3.1", { exact: true });
      await select.hover();
      await select.selectOption("C1");
      await expect(page.getByRole("table", { name: "Pairs" }).getByRole("row", { name: "3.1" })).toContainText("Your choice");
    }),
    step("The other row has no draft of its own, so it comes in as a new item.", async ({ page }) => {
      await point(page.getByRole("table", { name: "Pairs" }).getByRole("row", { name: "3.1" }).getByText("Your choice"));
    }),

    chapter("Confirm and import"),
    step("Proposed pairs apply only once you confirm them. Click Confirm 13 pairs.", async ({ page }) => {
      await page.getByRole("button", { name: /^Confirm \d+ pairs$/ }).click();
      await expect(page.getByText(/^\d+ pairs confirmed\. The rows above show what they change\.$/)).toBeVisible();
    }),
    step("The check runs again. Now 10 rows update their draft items, and 3 rows are new items, such as the reinforcement steel.", async ({ page }) => {
      await scrollTo(page.getByText("Updates", { exact: true }).first());
      await point(page.getByText("Updates", { exact: true }).first());
    }),
    step("Click Import.", async ({ page }) => {
      await page.getByRole("button", { name: /^Import \d+ rows?$/ }).click();
      await expect(page.getByText(/^Imported: \d+ new, \d+ updated/)).toBeVisible({ timeout: 30_000 });
    }),
    step("Each draft keeps its code and name, and now has the contract's unit, quantity and rate. Its links to the activities are kept.", async ({ page }) => {
      await point(page.getByRole("gridcell", { name: "RCC M25 columns", exact: true }));
    }),
    step("The BOQ value is now the contract's, about ₹4.5 Cr. Nothing red is left on the setup list.", async ({ page }) => {
      await point(page.getByText("BOQ value", { exact: true }).first());
    }),
    step("Next, place the quantities at the towers and floors. Video 4.4 shows how the waiting activities then link themselves."),
  ],
});
