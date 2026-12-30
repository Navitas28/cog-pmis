import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { login, needsConverter, newProject, oneAtATime, pick, tileValue, uniqueCode, watchConsole } from "./helpers";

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
  // The activity in the schedule table, not the wizard's preview row, which may still be on screen.
  await expect(page.getByRole("button", { name: "Details of Footings" })).toBeVisible();

  // The footings take longer: one update, the rest unchanged.
  plan[5] = ["1.2", "Footings", "21-10-2026", "15-11-2026", null, "1.1FS+2d", null];
  const again = await check(page, { name: "programme-rev1.xlsx", mimeType: XLSX, buffer: await xlsx(plan) });
  await expect(tileValue(page, "Updates")).toHaveText("2");
  await expect(tileValue(page, "No change")).toHaveText("1");
  // There is a schedule already, so the import asks; nothing is chosen for the person.
  await expect(again.getByText("This project already has 3 activities. What should this import do?")).toBeVisible();
  await expect(again.getByRole("button", { name: "Import 2 rows" })).toBeDisabled();
  await again.getByRole("radio", { name: "Rebase" }).click();
  await again.getByRole("button", { name: "Save: 2 changed" }).click();
  await expect(page.getByText("Imported: 0 new, 2 updated, 1 unchanged.")).toBeVisible();

  // MS Project XML adds a phase; a link to a task not in the file is a warning.
  const xml = await check(page, { name: "finishes.xml", mimeType: "application/xml", buffer: Buffer.from(msProject) });
  await expect(tileValue(page, "New activities")).toHaveText("2");
  await expect(xml.getByRole("note", { name: "Warnings" })).toContainText("Row 3: predecessor UID 99 of 3.1 is neither in the file nor in the schedule; the link is skipped.");
  await page.screenshot({ path: "test-results/schedule-import-xml.png" });
  await xml.getByRole("radio", { name: "Rebase" }).click();
  await expect(xml.getByRole("button", { name: "Save: 2 new" })).toBeDisabled();
  await xml.getByRole("radio", { name: "Keep all" }).click();
  await xml.getByRole("button", { name: "Save: 2 new" }).click();
  await expect(page.getByText("Imported: 2 new, 0 updated.")).toBeVisible();
  // In the schedule itself: the import dialog, which also lists the row, closes a moment after the message.
  await expect(page.getByRole("button", { name: "Details of Plastering" })).toBeVisible();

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

test("an import over a schedule settles each difference, or overrides it all, and both can be reverted", async ({ page }) => {
  const noErrors = watchConsole(page);
  const code = uniqueCode("RBS");
  await login(page);
  await newProject(page, "Building", code, `Rebase ${code}`);
  await page.getByRole("link", { name: "Schedule", exact: true }).click();
  const head = ["WBS", "Activity name", "Start", "Finish"];
  const old = await check(page, { name: "old.xlsx", mimeType: XLSX, buffer: await xlsx([head, ["1", "Excavation", "01-10-2026", "20-10-2026"], ["2", "Footings", "21-10-2026", "10-11-2026"], ["3", "Backfill", "11-11-2026", "20-11-2026"]]) });
  await old.getByRole("button", { name: "Import 3 rows" }).click();
  await expect(page.getByText("Imported: 3 new, 0 updated.")).toBeVisible();

  const revised = { name: "new.xlsx", mimeType: XLSX, buffer: await xlsx([head, ["1", "Excavation", "01-10-2026", "25-10-2026"], ["4", "Slab", "21-11-2026", "30-11-2026"]]) };
  const rebase = await check(page, revised);
  await rebase.getByRole("radio", { name: "Rebase" }).click();
  const missing = rebase.getByRole("table", { name: "Missing in file" });
  await missing.getByRole("row", { name: "2", exact: true }).getByRole("radio", { name: "Keep" }).click();
  await expect(rebase.getByRole("button", { name: "Save: 1 new, 1 changed" })).toBeDisabled();
  await missing.getByRole("row", { name: "3", exact: true }).getByRole("radio", { name: "Remove" }).click();
  await rebase.getByRole("tab", { name: "Updates (1)" }).click();
  await rebase.getByRole("row", { name: "Row 2" }).getByRole("radio", { name: "Keep old" }).click();
  await page.screenshot({ path: "test-results/schedule-rebase.png" });
  await rebase.getByRole("button", { name: "Save: 1 new, 1 removed" }).click();
  await expect(page.getByText("Imported: 1 new, 0 updated, 1 removed, 1 unchanged.")).toBeVisible();
  const details = (name: string) => page.getByRole("button", { name: `Details of ${name}` });
  await expect(details("Slab")).toBeVisible();
  await expect(details("Footings")).toBeVisible();
  await expect(details("Backfill")).toHaveCount(0);

  const override = await check(page, { ...revised, name: "all.xlsx" });
  await override.getByRole("radio", { name: "Override" }).click();
  await override.getByRole("button", { name: "Override 3 activities" }).click();
  await page.getByRole("dialog", { name: "Override the 3 existing activities?" }).getByRole("button", { name: "Override", exact: true }).click();
  await expect(page.getByText("Imported: 2 new, 0 updated, 3 removed.")).toBeVisible();
  await expect(details("Footings")).toHaveCount(0);

  await page.getByRole("link", { name: "Import log" }).click();
  const log = page.getByRole("table", { name: "Imports" });
  for (const [file, back] of [["all.xlsx", 3], ["new.xlsx", 1]] as const) {
    await log.getByRole("row", { name: file }).getByRole("button", { name: "Revert" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Revert import" }).click();
    await expect(page.getByText(new RegExp(`${file} reverted: .* ${back} brought back`))).toBeVisible();
  }
  await page.getByRole("link", { name: "Schedule", exact: true }).click();
  await expect(details("Backfill")).toBeVisible();
  await expect(details("Slab")).toHaveCount(0);
  noErrors();
});

/** The Primavera P6 sample of the schedule converter's tests (P6 XML): four WBS nodes over eleven activities. */
const p6Xml = readFileSync(path.join(__dirname, "../services/schedule-converter/src/test/resources/p6/p6-sample.pmxml"));

test("project manager imports a Primavera P6 XML schedule: the file is converted in the background, WBS nodes become summaries", async ({ page }) => {
  needsConverter();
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
  await dialog.getByRole("button", { name: "Check rows" }).click();
  await expect(tileValue(page, "New activities")).toHaveText("15");
  await expect(tileValue(page, "Errors")).toHaveText("0");
  await page.screenshot({ path: "test-results/schedule-import-p6.png" });
  await dialog.getByRole("button", { name: "Import 15 rows" }).click();
  await expect(page.getByText("Imported: 15 new, 0 updated.")).toBeVisible();
  // Activities sit under their WBS nodes: the top node open, the nodes under it folded.
  const activities = page.getByRole("table").last();
  // A WBS node shows its WBS code, never the key re-imports match it by.
  await expect(activities.getByRole("row", { name: "Substructure" })).toContainText("TWR-01.SUB");
  await expect(activities.getByRole("row", { name: "Substructure" })).not.toContainText("WBS:");
  await expect(activities.getByRole("row", { name: "Site handover" })).toContainText("A1000");
  await activities.getByRole("button", { name: "Expand Foundations" }).click();
  await expect(activities.getByRole("row", { name: "Raft Tower A" })).toContainText("A1040");
  await page.screenshot({ path: "test-results/schedule-import-p6-outline.png" });
  noErrors();
});

/** The Primavera P6 sample of the schedule converter's tests (XER): the same tower, with activity codes, UDFs and SS lags. */
const p6XerPath = path.join(__dirname, "../services/schedule-converter/src/test/resources/p6/p6-sample.xer");

/** The XER sample with a second project, "PH-02", of one activity under its own WBS node. */
function twoProjectXer(): Buffer {
  let table = "";
  const out: string[] = [];
  for (const line of readFileSync(p6XerPath, "utf8").split("\n")) {
    out.push(line);
    if (line.startsWith("%T")) table = line.split("\t")[1]!;
    if (!line.startsWith("%R")) continue;
    const c = line.split("\t");
    const copy = (edit: (d: string[]) => void) => {
      const d = [...c];
      edit(d);
      out.push(d.join("\t"));
    };
    if (table === "PROJECT" && c[1] === "4321") copy((d) => ((d[1] = "4322"), (d[13] = "PH-02")));
    if (table === "PROJWBS" && c[1] === "5000") copy((d) => ((d[1] = "5100"), (d[2] = "4322"), (d[9] = "PH-02"), (d[10] = "Pump house")));
    if (table === "TASK" && c[1] === "6001") copy((d) => ((d[1] = "6101"), (d[2] = "4322"), (d[3] = "5100"), (d[14] = "P1000"), (d[15] = "Pump house excavation")));
  }
  return Buffer.from(out.join("\n"));
}

test("project manager imports a Primavera P6 XER: BoQ Item UDFs wait as pending linked work, Activity IDs, codes, UDFs and SS lags show on the schedule", async ({ page }) => {
  needsConverter();
  const noErrors = watchConsole(page);
  const code = uniqueCode("XER");
  await login(page);
  await newProject(page, "Building", code, `XER ${code}`);
  await page.getByRole("link", { name: "Schedule", exact: true }).click();

  await page.getByRole("button", { name: "Import schedule" }).first().click();
  const dialog = page.getByRole("dialog");
  // The formats come from the API's readers.
  await expect(dialog.getByText("Drop your schedule file here")).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Import activities from Excel, MS Project, Primavera P6 or MPX" })).toBeVisible();
  await expect(dialog.getByText(/^Excel, MS Project, Primavera P6 or MPX \(\.xlsx, \.xls, \.xml, \.mpp, \.xer or \.mpx\)\./)).toBeVisible();
  await expect(dialog.locator('input[type="file"]')).toHaveAttribute("accept", ".xlsx,.xls,.xml,.mpp,.xer,.mpx");
  await page.screenshot({ path: "test-results/schedule-import-converted-upload.png" });
  await dialog.locator('input[type="file"]').setInputFiles(p6XerPath);
  await expect(dialog.getByText("First rows of the file")).toBeVisible({ timeout: 30_000 });
  // One project: no project step, no sheet or header row to pick.
  await expect(dialog.getByLabel("Project", { exact: true })).toHaveCount(0);
  await expect(dialog.getByLabel("Header row")).toHaveCount(0);
  // The BoQ Item UDF links by its exact header; the file's source fields are matched without being shown.
  await expect(dialog.getByLabel("BOQ items", { exact: true }).locator("option:checked")).toHaveText(/BoQ Item$/);
  await expect(dialog.getByLabel("Source fields", { exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("columnheader", { name: /Source fields/ })).toHaveCount(0);
  await expect(dialog.getByRole("columnheader", { name: /Tower/ })).toBeVisible();
  await page.screenshot({ path: "test-results/schedule-import-converted-map.png" });

  await dialog.getByRole("button", { name: "Check rows" }).click();
  await expect(tileValue(page, "New activities")).toHaveText("15");
  await expect(tileValue(page, "Errors")).toHaveText("0");
  // Not an error: this project has no BOQ item 2.1 yet, so the activity keeps it until the item has work assigned.
  await expect(dialog.getByRole("note", { name: "Warnings" })).toContainText("BOQ item 2.1 Earthwork excavation upto 1.5 m is not in the project yet. Activity A1010 keeps it as pending linked work");
  await expect(dialog.getByRole("row", { name: "Row 5" })).toContainText("Tower: A · BoQ Item: 2.1 Earthwork excavation upto 1.5 m · Planned Quantity: 1250.5");
  // The file's calendar has its own holiday, unlike the company's six-day week: offered, off by default.
  const calendar = dialog.getByRole("note", { name: "Calendar" });
  await expect(calendar).toContainText(/The file's "Six day week" works Mon, Tue, Wed, Thu, Fri, Sat, 8 hours a day, with 1 holiday\./);
  const useFile = calendar.getByRole("checkbox", { name: "Use the file's calendar for this project" });
  await expect(useFile).not.toBeChecked();
  await page.screenshot({ path: "test-results/schedule-import-converted-check.png" });
  // Using it adds the calendar to the company's list, which other specs change too: one at a time, and put back.
  await oneAtATime("tenant-settings", async () => {
    await useFile.check();
    await page.screenshot({ path: "test-results/schedule-import-calendar-choice.png" });
    await dialog.getByRole("button", { name: "Import 15 rows" }).click();
    await expect(page.getByText("Imported: 15 new, 0 updated.")).toBeVisible();
    await page.getByRole("link", { name: "Project settings", exact: true }).click();
    const projectCalendar = page.getByRole("group", { name: "Calendar", exact: true });
    await expect(projectCalendar.getByLabel("Calendar", { exact: true }).locator("option:checked")).toHaveText("Six day week");
    await projectCalendar.getByLabel(/Use the company setting/).check();
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("Project settings saved")).toBeVisible();
    await login(page, "admin@navkar.demo");
    await page.getByRole("link", { name: "Company settings" }).click();
    // Only the calendar this import added goes: a project import may have added others, which its projects use.
    await page.getByRole("group", { name: "Calendars", exact: true }).getByRole("button", { name: "Remove Six day week" }).click();
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("Company settings saved")).toBeVisible();
  });
  await login(page);
  await pick(page, "Switch project", `XER ${code}`);
  await page.getByRole("link", { name: "Schedule", exact: true }).click();

  const activities = page.getByRole("table").last();
  await activities.getByRole("button", { name: "Expand Excavation" }).click();
  await activities.getByRole("button", { name: "Expand Foundations" }).click();
  // Activity IDs as the codes, the activity codes beside the links, SS and FF lags in the predecessors.
  const excavationB = activities.getByRole("row", { name: "Excavation Tower B" });
  await expect(excavationB).toContainText("A1020");
  await expect(excavationB).toContainText("After A1010SS+2d");
  await expect(excavationB).toContainText("Tower: B");
  await expect(activities.getByRole("row", { name: "Raft Tower B" })).toContainText("After A1020, A1040FF+1d");
  await expect(activities.getByRole("row", { name: "Ground floor slab Tower B" })).toContainText("After A1050, A1060SS+3d");
  await expect(activities.getByRole("row", { name: "Ground floor slab Tower B" })).toContainText("Floor: GF · Tower: B");
  await page.screenshot({ path: "test-results/schedule-converted-outline.png", fullPage: true });

  // The detail of an activity: its ids in the file, the work it waits for, its codes and UDFs.
  await activities.getByRole("button", { name: "Details of Excavation Tower A" }).click();
  const detail = page.getByRole("dialog");
  await expect(detail.getByRole("heading", { name: "Excavation Tower A" })).toBeVisible();
  const fact = (label: string) => detail.getByRole("term").filter({ hasText: new RegExp(`^${label}$`) }).locator("xpath=following-sibling::dd[1]");
  await expect(fact("Activity ID")).toHaveText("A1010");
  await expect(fact("Unique ID")).toHaveText("6001");
  await expect(fact("BOQ items")).toContainText("2.1 Earthwork excavation upto 1.5 m");
  await expect(detail.getByText("Pending: links once this work is in the BOQ with a quantity assigned.")).toBeVisible();
  await expect(fact("Tower")).toHaveText("A");
  await expect(fact("Planned Quantity")).toHaveText("1250.5");
  await page.screenshot({ path: "test-results/schedule-converted-detail.png" });
  noErrors();
});

test("project manager picks one project of a P6 file that holds two", async ({ page }) => {
  needsConverter();
  const noErrors = watchConsole(page);
  const code = uniqueCode("XR2");
  await login(page);
  await newProject(page, "Building", code, `XER two ${code}`);
  await page.getByRole("link", { name: "Schedule", exact: true }).click();
  await page.getByRole("button", { name: "Import schedule" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.locator('input[type="file"]').setInputFiles({ name: "two.xer", mimeType: "application/octet-stream", buffer: twoProjectXer() });
  await expect(dialog.getByText("This file holds 2 projects. Choose the one to import.")).toBeVisible({ timeout: 30_000 });
  // Each card counts its project's activities.
  await expect(dialog.getByText("TWR-01 Tower block demo").locator("..")).toContainText("11 activities");
  await expect(dialog.getByText("PH-02 Pump house").locator("..")).toContainText("1 activity");
  await page.screenshot({ path: "test-results/schedule-import-converted-project.png" });
  await dialog.getByText("PH-02 Pump house").click();
  await expect(dialog.getByRole("radio", { name: "PH-02 Pump house" })).toBeChecked();
  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(dialog.getByText("First rows of the file")).toBeVisible();
  await expect(dialog.getByLabel("Project", { exact: true })).toHaveValue("PH-02 Pump house");
  await expect(dialog.getByText("Pump house excavation")).toBeVisible();
  await dialog.getByRole("button", { name: "Check rows" }).click();
  // Its one activity, which sits right under the project's own WBS node.
  await expect(tileValue(page, "New activities")).toHaveText("1");
  noErrors();
});

/** The customer's MS Project file (docs/samples/project.mpp, kept out of git): 166 tasks under an outline that mirrors the BOQ. */
const mppPath = path.join(__dirname, "../docs/samples/project.mpp");

test("project manager imports an MS Project .mpp schedule, and importing it again changes nothing", async ({ page }) => {
  needsConverter();
  test.skip(!existsSync(mppPath), "docs/samples/project.mpp is not in this checkout (it is kept out of git); copy the customer's file there to run this test.");
  test.setTimeout(180_000);
  const noErrors = watchConsole(page);
  const code = uniqueCode("MPP");
  await login(page);
  await newProject(page, "Building", code, `MPP ${code}`);
  await page.getByRole("link", { name: "Schedule", exact: true }).click();

  const check = async () => {
    await page.getByRole("button", { name: "Import schedule" }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.locator('input[type="file"]').setInputFiles(mppPath);
    await expect(dialog.getByText("First rows of the file")).toBeVisible({ timeout: 60_000 });
    await expect(dialog.getByText("166 data rows", { exact: false })).toBeVisible();
    await dialog.getByRole("button", { name: "Check rows" }).click();
    await expect(tileValue(page, "Errors")).toHaveText("0", { timeout: 60_000 });
    return dialog;
  };
  const first = await check();
  await expect(tileValue(page, "New activities")).toHaveText("166");
  // The file works a five-day week, the project the company's six-day calendar: the check step says so and offers the
  // file's calendar, off by default (the P6 XER test uses it).
  const calendar = first.getByRole("note", { name: "Calendar" });
  await expect(calendar).toContainText(/The file's "Standard" works Mon, Tue, Wed, Thu, Fri, 8 hours a day/);
  await expect(calendar.getByRole("checkbox", { name: "Use the file's calendar for this project" })).not.toBeChecked();
  await page.screenshot({ path: "test-results/schedule-import-mpp-check.png" });
  await first.getByRole("button", { name: "Import 166 rows" }).click();
  await expect(page.getByText("Imported: 166 new, 0 updated.")).toBeVisible({ timeout: 60_000 });
  await expect(first).toBeHidden();
  await expect(page.getByRole("row", { name: "EXCAVATION" })).toBeVisible();
  await page.screenshot({ path: "test-results/schedule-mpp.png", fullPage: true });

  const again = await check();
  await expect(tileValue(page, "No change")).toHaveText("166");
  // Left off, the project kept its calendar, so the choice is offered again.
  await expect(again.getByRole("note", { name: "Calendar" })).toBeVisible();
  await expect(tileValue(page, "New activities")).toHaveText("0");
  await expect(tileValue(page, "Updates")).toHaveText("0");
  await expect(again.getByRole("button", { name: "Nothing to import" })).toBeDisabled();
  await page.screenshot({ path: "test-results/schedule-import-mpp-again.png" });
  noErrors();
});
