import { expect, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import path from "node:path";
import { login, newProject, SAMPLES, tileValue, uniqueCode, watchConsole } from "./helpers";

/**
 * Backlog F1b (domain model 20.2, ADR 0021): the generic import wizard (upload, column matching, dry run with per-cell
 * errors, confirm), re-imports that update instead of duplicating, large files in the background, and the import log
 * with batch revert.
 */

async function xlsx(rows: (string | number | null)[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Data");
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Opens the wizard, uploads the file and checks its rows with the suggested columns. */
async function uploadAndCheck(page: Page, rows: (string | number | null)[][], name = "import.xlsx") {
  await page.getByRole("button", { name: "Import Excel" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator('input[type="file"]').setInputFiles({ name, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: await xlsx(rows) });
  await expect(dialog.getByText("First rows of the file")).toBeVisible();
  return dialog;
}

test("admin imports parties with a per-cell error, re-imports them as updates and reverts the update from the import log", async ({ page }) => {
  const noErrors = watchConsole(page);
  const tag = uniqueCode("P");
  await login(page, "admin@navkar.demo");
  await page.getByRole("link", { name: "Company settings" }).click();
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Parties" }).click();

  const dialog = await uploadAndCheck(page, [
    ["Company name", "Roles", "GSTIN"],
    [`${tag} Cement`, "Vendor", "29AAACA0001A1Z5"],
    [`${tag} Steel`, "Vendor, Subcontractor", null],
    [`${tag} Landlord`, "Landlord", null],
  ]);
  // Columns are matched by their headers and aliases.
  await expect(dialog.getByRole("combobox", { name: "Name" })).toHaveValue("0");
  await expect(dialog.getByRole("combobox", { name: "Tax id" })).toHaveValue("2");
  await page.screenshot({ path: "test-results/imports-mapping.png" });
  await dialog.getByRole("button", { name: "Check rows" }).click();

  await expect(tileValue(page, "New parties")).toHaveText("2");
  await expect(tileValue(page, "Errors")).toHaveText("1");
  const bad = dialog.getByRole("row", { name: "Row 4" });
  await expect(bad.getByText(/B: Roles must be one of/)).toBeVisible();
  await expect(bad.getByRole("cell", { name: "Landlord", exact: true })).toHaveAttribute("title", /Roles must be one of/);
  await page.screenshot({ path: "test-results/imports-dry-run.png" });
  await dialog.getByRole("button", { name: "Import 2 rows" }).click();
  await expect(page.getByText("Imported: 2 new, 0 updated. 1 row with errors was not imported.")).toBeVisible();
  await expect(page.getByRole("row", { name: `${tag} Steel` })).toBeVisible();

  // The same names again: one changes, one does not; no duplicates.
  const again = await uploadAndCheck(page, [
    ["Name", "Roles", "Tax id"],
    [`${tag} Cement`, "Vendor", "29AAACA0001A1Z5"],
    [`${tag} Steel`, "Vendor", "27BBBCB0002B1Z5"],
  ]);
  await again.getByRole("button", { name: "Check rows" }).click();
  await expect(tileValue(page, "Updates")).toHaveText("1");
  await expect(tileValue(page, "No change")).toHaveText("1");
  await again.getByRole("button", { name: "Import 1 row" }).click();
  await expect(page.getByText("Imported: 0 new, 1 updated, 1 unchanged.")).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(`^${tag}`) })).toHaveCount(2);
  await expect(page.getByRole("row", { name: `${tag} Steel` })).toContainText("27BBBCB0002B1Z5");

  await page.getByRole("link", { name: "Import log" }).click();
  const log = page.getByRole("table", { name: "Imports" });
  await expect(log.getByRole("row")).not.toHaveCount(1);
  const latest = log.getByRole("row").nth(1);
  await expect(latest).toContainText("1 updated, 1 unchanged");
  await page.screenshot({ path: "test-results/imports-log.png" });
  await latest.getByRole("button", { name: "Revert" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revert import" }).click();
  await expect(page.getByText(/reverted: 0 removed, 1 restored/)).toBeVisible();
  await expect(latest).toContainText("Reverted");
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Parties" }).click();
  await expect(page.getByRole("row", { name: `${tag} Steel` })).not.toContainText("27BBBCB0002B1Z5");
  noErrors();
});

test("a large file is checked and imported in the background with its progress shown", async ({ page }) => {
  test.setTimeout(300_000);
  const noErrors = watchConsole(page);
  const tag = uniqueCode("BULK");
  await login(page, "admin@navkar.demo");
  await page.goto("/settings/parties");
  const rows: string[][] = [["Name", "Roles"]];
  for (let i = 0; i < 1001; i++) rows.push([`${tag} ${String(i).padStart(4, "0")}`, "Vendor"]);
  const dialog = await uploadAndCheck(page, rows, "bulk.xlsx");
  await dialog.getByRole("button", { name: "Check rows" }).click();
  await expect(dialog.getByRole("status")).toContainText("Checking 1,001 rows");
  await page.screenshot({ path: "test-results/imports-background.png" });
  // Background jobs share one queue with other imports (a 10,000-row BOQ of another test), so allow for waiting.
  await expect(tileValue(page, "New parties")).toHaveText("1,001", { timeout: 120_000 });
  await dialog.getByRole("button", { name: "Import 1,001 rows" }).click();
  await expect(page.getByText("Imported: 1,001 new, 0 updated.")).toBeVisible({ timeout: 120_000 });
  noErrors();
});

test("project manager imports a location tree and a revert is refused while a record changed since", async ({ page }) => {
  // The refused revert answers 409, which the browser logs.
  const noErrors = watchConsole(page, [/status of 409 \(Conflict\)/]);
  const code = uniqueCode("IMP");
  await login(page);
  await newProject(page, "Building", code, `Import ${code}`);

  const tree = [
    ["Code", "Location", "Type", "Parent code"],
    [`${code}-T1`, "Tower A", "Tower", `${code}-B1`],
    [`${code}-S`, "Import site", "Site", null],
    [`${code}-B1`, "Block 1", "Building", `${code}-S`],
  ];
  const dialog = await uploadAndCheck(page, tree, "locations.xlsx");
  await dialog.getByRole("button", { name: "Check rows" }).click();
  await expect(tileValue(page, "New locations")).toHaveText("3");
  await dialog.getByRole("button", { name: "Import 3 rows" }).click();
  await expect(page.getByText("Imported: 3 new, 0 updated.")).toBeVisible();
  await expect(page.getByText("Tower A")).toBeVisible();

  // A second file renames the tower; then someone renames it again on screen.
  const rename = await uploadAndCheck(page, [tree[0]!, [`${code}-T1`, "Tower B", "Tower", `${code}-B1`]], "rename.xlsx");
  await rename.getByRole("button", { name: "Check rows" }).click();
  await expect(rename.getByRole("row", { name: "Row 2" })).toContainText("Tower A");
  await rename.getByRole("button", { name: "Import 1 row" }).click();
  await expect(page.getByText("Imported: 0 new, 1 updated.")).toBeVisible();
  const tower = page.getByRole("group", { name: "Tower B" });
  await tower.hover();
  await tower.getByTitle("Rename").click();
  await page.getByRole("dialog").getByRole("textbox").fill("Tower C");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Tower C")).toBeVisible();

  await page.getByRole("link", { name: "Import log" }).click();
  const log = page.getByRole("table", { name: "Imports" });
  await log.getByRole("row", { name: "rename.xlsx" }).getByRole("button", { name: "Revert" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revert import" }).click();
  const refusal = page.getByRole("status").filter({ hasText: `This import cannot be reverted: ${code}-T1 was changed after it.` });
  await expect(refusal).toBeVisible();
  await refusal.getByRole("button", { name: "Dismiss" }).click();

  // The first import created the tower, changed since too: deleting it would lose the new name.
  await log.getByRole("row", { name: "locations.xlsx" }).getByRole("button", { name: "Revert" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revert import" }).click();
  await expect(refusal).toBeVisible();
  await refusal.getByRole("button", { name: "Dismiss" }).click();
  await expect(log.getByRole("row", { name: "locations.xlsx" })).not.toContainText("Reverted");

  // Named back as the second import left it, the imports revert newest first: the first created the tree and
  // nothing uses it yet.
  await page.getByRole("main").getByRole("button", { name: "Back", exact: true }).click();
  const renamed = page.getByRole("group", { name: "Tower C" });
  await renamed.hover();
  await renamed.getByTitle("Rename").click();
  await page.getByRole("dialog").getByRole("textbox").fill("Tower B");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Tower B")).toBeVisible();
  await page.getByRole("link", { name: "Import log" }).click();
  await log.getByRole("row", { name: "rename.xlsx" }).getByRole("button", { name: "Revert" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revert import" }).click();
  await expect(page.getByText(/reverted: 0 removed, 1 restored/)).toBeVisible();
  await log.getByRole("row", { name: "locations.xlsx" }).getByRole("button", { name: "Revert" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revert import" }).click();
  await expect(page.getByText(/reverted: 3 removed, 0 restored/)).toBeVisible();
  await expect(log.getByRole("row", { name: "locations.xlsx" })).toContainText("Reverted");
  await page.getByRole("main").getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Locations", exact: true })).toBeVisible();
  await expect(page.getByText("Tower B")).toHaveCount(0);
  noErrors();
});

test("a BOQ row left out shows its text, and the check dialog stays put when a filter shows fewer rows", async ({ page }) => {
  const noErrors = watchConsole(page);
  // The laptop size of the help videos, where the dialog is shorter than the screen.
  await page.setViewportSize({ width: 1366, height: 768 });
  await login(page);
  await newProject(page, "Building", uniqueCode("LO"), "Left out rows");
  await page.getByRole("link", { name: "BOQ", exact: true }).click();
  await page.getByRole("button", { name: "Import Excel" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.locator('input[type="file"]').setInputFiles(path.join(SAMPLES, "sample-building-boq.xlsx"));
  await dialog.getByRole("button", { name: "Check rows" }).click();
  await expect(tileValue(page, "No change")).toHaveText("1");
  await expect(dialog.getByRole("row", { name: "Row 5" })).toBeVisible();
  const before = await dialog.boundingBox();

  await dialog.getByRole("tab", { name: /^No change/ }).click();
  const subtotal = dialog.getByRole("row", { name: "Row 12" });
  await expect(subtotal).toContainText("Left out");
  await expect(subtotal).toContainText("Sub Total - Earthwork");
  await expect(subtotal).toContainText("Total or tax row");
  await expect(dialog.getByRole("row", { name: "Row 5" })).toHaveCount(0);
  expect(await dialog.boundingBox()).toEqual(before);
  noErrors();
});
