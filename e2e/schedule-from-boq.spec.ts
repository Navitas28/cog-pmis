import { expect, test } from "@playwright/test";
import { login, newProject, tileValue, uniqueCode, watchConsole } from "./helpers";
import ExcelJS from "exceljs";

/** Building the schedule from the BOQ (ADR 0050): offered after a BOQ import, dates, preview, save, and revert. */
test("project manager builds the schedule from an imported BOQ on tentative dates", async ({ page }) => {
  // Two imports, a save and two edits, one after the other.
  test.setTimeout(150_000);
  const noErrors = watchConsole(page);
  const code = uniqueCode("SFB");
  await login(page);
  await newProject(page, "Building", code, `From BOQ ${code}`);
  await page.getByRole("link", { name: "Schedule", exact: true }).click();
  await expect(page.getByRole("button", { name: "Build from BOQ" })).toBeDisabled();

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("BOQ");
  for (const r of [
    ["Item code", "Description", "Unit", "Quantity", "Rate"],
    ["1", "Concrete", null, null, null],
    ["1.1", "Slab", "cum", 100, 7500],
    ["1.2", "Columns", "cum", 40, 8200],
    ["2", "Brickwork", "cum", 60, 5200],
  ])
    ws.addRow(r);
  await page.getByRole("link", { name: "BOQ", exact: true }).click();
  await page.getByRole("button", { name: "Import Excel" }).click();
  const wizard = page.getByRole("dialog");
  await wizard.locator('input[type="file"]').setInputFiles({ name: "boq.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(await wb.xlsx.writeBuffer()) });
  await wizard.getByRole("button", { name: "Check rows" }).click();
  await wizard.getByRole("button", { name: "Import 4 rows" }).click();

  await page.getByRole("note", { name: "Schedule" }).getByRole("button", { name: "Build schedule" }).click();
  const dialog = page.getByRole("dialog");
  // The end cannot be before the start.
  await dialog.getByLabel("Tentative start").fill("2027-04-01");
  await dialog.getByLabel("Tentative end").fill("2027-03-01");
  await expect(dialog.getByText("The end date is before the start date")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Preview" })).toBeDisabled();
  await dialog.getByLabel("Tentative end").fill("2027-09-30");
  await dialog.getByRole("button", { name: "Preview" }).click();

  // Everything spans the overall dates; a group's date fills the items under it.
  await expect(dialog.getByLabel("End of 1.2 Columns")).toHaveValue("2027-09-30");
  await dialog.getByLabel("End of 1 Concrete").fill("2027-06-30");
  await expect(dialog.getByLabel("End of 1.2 Columns")).toHaveValue("2027-06-30");
  await expect(dialog.getByLabel("End of 2 Brickwork")).toHaveValue("2027-09-30");
  await dialog.getByLabel("End of 2 Brickwork").fill("2027-12-31");
  await expect(dialog.getByRole("alert")).toContainText("outside the overall dates");
  await expect(dialog.getByRole("button", { name: "Save 3 activities" })).toBeDisabled();
  await dialog.getByLabel("End of 2 Brickwork").fill("2027-09-30");
  await page.screenshot({ path: "test-results/schedule-from-boq-preview.png" });
  await dialog.getByRole("button", { name: "Save 3 activities" }).click();
  await expect(page.getByText("Schedule built from the BOQ: 3 activities with tentative dates.")).toBeVisible();
  await expect(page.getByRole("note", { name: "Schedule" })).toHaveCount(0);

  await page.getByRole("link", { name: "Schedule", exact: true }).click();
  await expect(tileValue(page, "Activities")).toContainText("3");
  await expect(page.getByRole("note", { name: "Tentative dates" })).toBeVisible();
  await expect(page.getByRole("row", { name: "Slab" })).toContainText("30 Jun 2027");
  await page.screenshot({ path: "test-results/schedule-from-boq.png" });

  // Dates are changed on the page itself; put back, so the import can be reverted.
  for (const [end, shown] of [["2027-08-15", "15 Aug 2027"], ["2027-06-30", "30 Jun 2027"]] as const) {
    await page.getByRole("button", { name: "Edit dates" }).click();
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await page.getByLabel("End of 1.1 Slab").fill(end);
    await page.getByRole("button", { name: "Save 1 activity" }).click();
    await expect(page.getByText("Dates of 1 activity saved.").last()).toBeVisible();
    await expect(page.getByRole("row", { name: "Slab" })).toContainText(shown);
  }

  await page.getByRole("link", { name: "Import log" }).click();
  await page.getByRole("row", { name: "Schedule from BOQ" }).getByRole("button", { name: "Revert" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revert import" }).click();
  await expect(page.getByText(/reverted: 4 removed/)).toBeVisible();
  await page.getByRole("link", { name: "Schedule", exact: true }).click();
  await expect(page.getByRole("button", { name: "Build from BOQ" })).toBeEnabled();
  noErrors();
});
