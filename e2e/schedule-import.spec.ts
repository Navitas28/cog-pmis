import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { login, newProject, tileValue, uniqueCode, watchConsole } from "./helpers";

/**
 * Backlog F1c: the schedule imports through the generic import wizard from Excel and MS Project XML, a re-import
 * updates activities by WBS code instead of duplicating them, and the import log reverts a batch.
 */

async function xlsx(rows: (string | null)[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Programme");
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const msProject = `<?xml version="1.0" encoding="UTF-8"?>
<Project xmlns="http://schemas.microsoft.com/project">
  <Tasks>
    <Task><UID>0</UID><ID>0</ID><Name>Programme</Name><OutlineLevel>0</OutlineLevel></Task>
    <Task><UID>5</UID><ID>1</ID><Name>Finishes</Name><WBS>3</WBS><OutlineLevel>1</OutlineLevel><Summary>1</Summary></Task>
    <Task><UID>6</UID><ID>2</ID><Name>Plastering</Name><WBS>3.1</WBS><OutlineLevel>2</OutlineLevel><Start>2026-12-01T08:00:00</Start><Finish>2026-12-20T17:00:00</Finish>
      <PredecessorLink><PredecessorUID>99</PredecessorUID><Type>1</Type></PredecessorLink>
    </Task>
  </Tasks>
</Project>`;

/** Opens the wizard from the schedule page, uploads a file and checks its rows with the suggested columns. */
async function check(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  await page.getByRole("button", { name: "Import schedule" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.locator('input[type="file"]').setInputFiles(file);
  await expect(dialog.getByText("First rows of the file")).toBeVisible();
  await dialog.getByRole("button", { name: "Check rows" }).click();
  return dialog;
}

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

test("project manager imports a schedule from Excel and MS Project, re-imports it as updates and reverts from the import log", async ({ page }) => {
  const noErrors = watchConsole(page);
  const code = uniqueCode("SCH");
  await login(page);
  await newProject(page, "Building", code, `Schedule ${code}`);
  await page.getByRole("link", { name: "Schedule", exact: true }).click();
  await expect(page.getByText("No schedule yet")).toBeVisible();

  const plan = [
    ["Programme of works"],
    [],
    ["WBS", "Activity name", "Start", "Finish", "Duration", "Predecessors", "Responsible"],
    ["1", "Substructure", null, null, null, null, null],
    ["1.1", "Excavation", "01-10-2026", "20-10-2026", null, null, "Ravi"],
    ["1.2", "Footings", "21-10-2026", null, "3w", "1.1FS+2d", null],
  ];
  const first = await check(page, { name: "programme.xlsx", mimeType: XLSX, buffer: await xlsx(plan) });
  await expect(tileValue(page, "New activities")).toHaveText("3");
  await expect(tileValue(page, "Errors")).toHaveText("0");
  // The finish of the footings comes from their duration; the summary spans its activities.
  await expect(first.getByRole("row", { name: "Row 6" })).toContainText("10 Nov 2026");
  await expect(first.getByRole("row", { name: "Row 4" })).toContainText("1 Oct 2026");
  await page.screenshot({ path: "test-results/schedule-import-check.png" });
  await first.getByRole("button", { name: "Import 3 rows" }).click();
  await expect(page.getByText("Imported: 3 new, 0 updated.")).toBeVisible();
  await expect(page.getByText("Footings", { exact: true })).toBeVisible();

  // The footings take longer: one update, the rest unchanged.
  plan[5] = ["1.2", "Footings", "21-10-2026", "15-11-2026", null, "1.1FS+2d", null];
  const again = await check(page, { name: "programme-rev1.xlsx", mimeType: XLSX, buffer: await xlsx(plan) });
  await expect(tileValue(page, "Updates")).toHaveText("2");
  await expect(tileValue(page, "No change")).toHaveText("1");
  await again.getByRole("button", { name: "Import 2 rows" }).click();
  await expect(page.getByText("Imported: 0 new, 2 updated, 1 unchanged.")).toBeVisible();

  // MS Project XML adds a phase; a link to a task not in the file is a warning.
  const xml = await check(page, { name: "finishes.xml", mimeType: "application/xml", buffer: Buffer.from(msProject) });
  await expect(tileValue(page, "New activities")).toHaveText("2");
  await expect(xml.getByRole("note", { name: "Warnings" })).toContainText("Row 3: predecessor UID 99 of 3.1 is neither in the file nor in the schedule; the link is skipped.");
  await page.screenshot({ path: "test-results/schedule-import-xml.png" });
  await xml.getByRole("button", { name: "Import 2 rows" }).click();
  await expect(page.getByText("Imported: 2 new, 0 updated.")).toBeVisible();
  await expect(page.getByText("Plastering")).toBeVisible();

  await page.getByRole("link", { name: "Import log" }).click();
  const log = page.getByRole("table", { name: "Imports" });
  await log.getByRole("row", { name: "programme-rev1.xlsx" }).getByRole("button", { name: "Revert" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revert import" }).click();
  await expect(page.getByText(/reverted: 0 removed, 2 restored/)).toBeVisible();
  await log.getByRole("row", { name: "finishes.xml" }).getByRole("button", { name: "Revert" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revert import" }).click();
  await expect(page.getByText(/reverted: 2 removed, 0 restored/)).toBeVisible();
  await page.getByRole("link", { name: "Schedule", exact: true }).click();
  await expect(page.getByText("Plastering")).toHaveCount(0);
  await expect(page.getByText("Footings", { exact: true })).toBeVisible();
  noErrors();
});

/** The Primavera P6 sample of the schedule converter's tests (P6 XML): four WBS nodes over eleven activities. */
const p6Xml = readFileSync(path.join(__dirname, "../services/schedule-converter/src/test/resources/p6/p6-sample.pmxml"));

test("project manager imports a Primavera P6 XML schedule: the file is converted in the background, WBS nodes become summaries", async ({ page }) => {
  const noErrors = watchConsole(page);
  const code = uniqueCode("P6X");
  await login(page);
  await newProject(page, "Building", code, `P6 ${code}`);
  await page.getByRole("link", { name: "Schedule", exact: true }).click();

  await page.getByRole("button", { name: "Import schedule" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.locator('input[type="file"]').setInputFiles({ name: "tower.xml", mimeType: "application/xml", buffer: p6Xml });
  // Read by the converter in the background job; the columns show once it is done.
  await expect(dialog.getByText("First rows of the file")).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByLabel("Parent", { exact: true })).toHaveValue("7");
  // No BOQ in this project yet: the file's "BoQ Item" UDF is not linked.
  await dialog.getByLabel("BOQ items", { exact: true }).selectOption("");
  await dialog.getByRole("button", { name: "Check rows" }).click();
  await expect(tileValue(page, "New activities")).toHaveText("15");
  await expect(tileValue(page, "Errors")).toHaveText("0");
  await page.screenshot({ path: "test-results/schedule-import-p6.png" });
  await dialog.getByRole("button", { name: "Import 15 rows" }).click();
  await expect(page.getByText("Imported: 15 new, 0 updated.")).toBeVisible();
  // Activities sit under their WBS nodes: the top node open, the nodes under it folded.
  const activities = page.getByRole("table").last();
  await expect(activities.getByRole("row", { name: "Substructure" })).toContainText("WBS:5001");
  await expect(activities.getByRole("row", { name: "Site handover" })).toContainText("A1000");
  await activities.getByRole("button", { name: "Expand Foundations" }).click();
  await expect(activities.getByRole("row", { name: "Raft Tower A" })).toContainText("A1040");
  await page.screenshot({ path: "test-results/schedule-import-p6-outline.png" });
  noErrors();
});
