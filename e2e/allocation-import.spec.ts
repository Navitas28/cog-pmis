import { expect, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { importBoq, login, newProject, roadStretches, tileValue, uniqueCode, watchConsole } from "./helpers";

/**
 * Backlog F1c (domain model 10.4 and 20.2, ADR 0021): allocations imported from Excel on the BOQ page through the
 * generic wizard, matched by item, location, layer, chainage range and side on re-import, and reverted from the import
 * log unless progress is reported on them.
 */

type Cell = string | number | null;
const HEADER = ["Item code", "Location code", "Quantity", "From chainage", "To chainage", "Side", "Layer"];

async function xlsx(rows: Cell[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Allocations");
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Opens the allocation import from the BOQ page, uploads the rows and checks them. */
async function importRows(page: Page, rows: Cell[][], name: string) {
  await page.getByRole("button", { name: "Import allocations" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator('input[type="file"]').setInputFiles({ name, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: await xlsx([HEADER, ...rows]) });
  await expect(dialog.getByText("First rows of the file")).toBeVisible();
  await dialog.getByRole("button", { name: "Check rows" }).click();
  return dialog;
}

test("project manager imports allocations, re-imports them as updates, and a revert is refused once progress is reported", async ({ page }) => {
  // The refused revert answers 409, which the browser logs.
  const noErrors = watchConsole(page, [/status of 409 \(Conflict\)/]);
  const code = uniqueCode("ALI");
  await login(page);
  await newProject(page, "Road", code, `Allocations ${code}`);
  await roadStretches(page);
  await importBoq(page, "sample-road-boq.xlsx");
  const projectId = /projects\/([0-9a-f-]{36})/.exec(page.url())![1]!;

  const first = await importRows(
    page,
    [
      ["B1", "P1-ST1", 9300, null, null, null, "GSB"],
      ["B1", "P1-ST2", 9300, null, null, null, "GSB"],
      ["B1", "P1-ST9", 100, null, null, null, "GSB"],
    ],
    "first.xlsx",
  );
  await expect(tileValue(page, "New allocations")).toHaveText("2");
  await expect(tileValue(page, "Errors")).toHaveText("1");
  await expect(first.getByRole("row", { name: "Row 4" }).getByText(/No location has code P1-ST9 in this project/)).toBeVisible();
  await page.screenshot({ path: "test-results/allocation-import-dry-run.png" });
  await first.getByRole("button", { name: "Import 2 rows" }).click();
  await expect(page.getByText("Imported: 2 new, 0 updated. 1 row with errors was not imported.")).toBeVisible();

  // The same allocations again, one with a new quantity, plus a third stretch: an update, no duplicates.
  const second = await importRows(
    page,
    [
      ["B1", "P1-ST1", 9000, null, null, null, "GSB"],
      ["B1", "P1-ST2", 9300, 2500, 5000, "Both", "GSB"],
      ["B1", "P1-ST3", 9300, null, null, null, "GSB"],
    ],
    "second.xlsx",
  );
  await expect(tileValue(page, "Updates")).toHaveText("1");
  await expect(tileValue(page, "No change")).toHaveText("1");
  await expect(tileValue(page, "New allocations")).toHaveText("1");
  await second.getByRole("button", { name: "Import 2 rows" }).click();
  await expect(page.getByText("Imported: 1 new, 1 updated, 1 unchanged.")).toBeVisible();

  const allocations = (await (await page.request.get(`/api/v1/projects/${projectId}/allocations`)).json()) as { id: string; locationCode: string; quantity: string }[];
  expect(allocations.map((a) => [a.locationCode, Number(a.quantity)]).sort()).toEqual([
    ["P1-ST1", 9000],
    ["P1-ST2", 9300],
    ["P1-ST3", 9300],
  ]);
  // Progress on the second stretch, which the first file created.
  const st2 = allocations.find((a) => a.locationCode === "P1-ST2")!;
  expect((await page.request.post("/api/v1/projects/" + projectId + "/progress-entries", { data: { mode: "allocations", workDate: "2026-12-01", entries: [{ allocationId: st2.id, quantity: 100 }] } })).status()).toBe(201);

  await page.getByRole("link", { name: "Import log" }).click();
  const log = page.getByRole("table", { name: "Imports" });
  await log.getByRole("row", { name: "second.xlsx" }).getByRole("button", { name: "Revert" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revert import" }).click();
  await expect(page.getByText(/reverted: 1 removed, 1 restored/)).toBeVisible();
  await log.getByRole("row", { name: "first.xlsx" }).getByRole("button", { name: "Revert" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revert import" }).click();
  await expect(page.getByText("This import cannot be reverted: Allocation of B1 at P1-ST2 has progress reported.")).toBeVisible();
  await page.screenshot({ path: "test-results/allocation-import-log.png" });
  await page.getByRole("main").getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByRole("heading", { name: "BOQ", exact: true })).toBeVisible();
  await page.screenshot({ path: "test-results/allocation-import-boq.png" });

  const after = (await (await page.request.get(`/api/v1/projects/${projectId}/allocations`)).json()) as { locationCode: string; quantity: string }[];
  expect(after.map((a) => [a.locationCode, Number(a.quantity)]).sort()).toEqual([
    ["P1-ST1", 9300],
    ["P1-ST2", 9300],
  ]);
  noErrors();
});
