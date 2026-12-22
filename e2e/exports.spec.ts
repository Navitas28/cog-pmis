import { expect, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { readFile } from "node:fs/promises";
import { boqExcel, login, pick, watchConsole } from "./helpers";

/**
 * Backlog F1a (ADR 0021): every entity exports to Excel from its screen, with the screen's filters and only the
 * columns the role sees.
 */

/** Clicks the button, waits for the download and reads its first sheet. */
async function download(page: Page, click: () => Promise<void>) {
  const pending = page.waitForEvent("download");
  await click();
  const file = await pending;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await readFile(await file.path())) as unknown as ArrayBuffer);
  const ws = wb.worksheets[0]!;
  const header = (ws.getRow(1).values as unknown[]).slice(1).map(String);
  const rows: unknown[][] = [];
  for (let r = 2; r <= ws.rowCount; r++) rows.push(header.map((_, i) => ws.getRow(r).getCell(i + 1).value));
  return { name: file.suggestedFilename(), header, rows };
}

const exportButton = (page: Page) => page.getByRole("button", { name: "Export Excel" });

test("project manager exports the BOQ, an item's allocations, the schedule and the locations with the screen's filters", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page);
  await pick(page, "Switch project", "Whitefield Residences");
  const nav = page.getByRole("complementary", { name: "Main navigation" });

  await nav.getByRole("link", { name: "BOQ", exact: true }).click();
  await page.getByPlaceholder("Search code or description").fill("slab");
  // The seeded building BOQ has one slab item; the grid shows it under its parent (backlog F2), the file has only it.
  await expect(page.getByText(/^1 of [\d,]+ match$/)).toBeVisible();
  await expect(page.locator('.ag-row [col-id="code"]')).toHaveCount(2);
  const boq = await download(page, () => boqExcel(page, "Export Excel"));
  expect(boq.name).toBe("WFR-01-boq.xlsx");
  expect(boq.header).toEqual(["Code", "BOQ item", "Description", "Category", "Unit", "Quantity", "Rate", "Amount", "Budget quantity", "Budget rate", "Budget amount", "Allocated", "Done", "Status"]);
  expect(boq.rows.map((r) => r[1])).toEqual(["RCC M25 slabs and beams"]);
  expect(boq.rows.map((r) => r[3])).toEqual(["Structure"]);

  // One item's allocations, from its allocation drawer.
  await page.getByPlaceholder("Search code or description").fill("");
  await expect(page.getByText(/^1 of [\d,]+ match$/)).toBeHidden();
  const assigned = page.locator('.ag-row [col-id="assigned"] button').first();
  await assigned.click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByText("Current assignments")).toBeVisible();
  // The assignments load after the drawer opens; count them once they are there.
  await expect(drawer.getByRole("button", { name: "Remove assignment" }).first()).toBeVisible();
  const places = await drawer.getByRole("button", { name: "Remove assignment" }).count();
  await page.screenshot({ path: "test-results/exports-allocation-drawer.png" });
  const allocations = await download(page, () => drawer.getByRole("button", { name: "Export Excel" }).click());
  expect(allocations.name).toBe("WFR-01-allocations.xlsx");
  expect(allocations.header.slice(0, 4)).toEqual(["BOQ item code", "BOQ item", "Location code", "Location"]);
  expect(allocations.rows.length).toBe(places);
  expect(new Set(allocations.rows.map((r) => r[0])).size).toBe(1);
  await drawer.getByRole("button", { name: "Close" }).click();

  await nav.getByRole("link", { name: "Schedule", exact: true }).click();
  await page.getByRole("tab", { name: /^Critical/ }).click();
  const critical = await page.getByRole("tab", { name: /^Critical/ }).innerText();
  await page.screenshot({ path: "test-results/exports-schedule.png" });
  const schedule = await download(page, () => exportButton(page).click());
  expect(schedule.name).toBe("WFR-01-schedule.xlsx");
  expect(schedule.header.slice(0, 2)).toEqual(["WBS", "Activity"]);
  expect(schedule.rows.length).toBe(Number(critical.replace(/\D+/g, "")));

  await nav.getByRole("link", { name: "Locations", exact: true }).click();
  await page.screenshot({ path: "test-results/exports-locations.png" });
  const locations = await download(page, () => exportButton(page).click());
  expect(locations.header).toEqual(["Code", "Location", "Type", "Parent code", "From chainage", "To chainage", "Side", "Allocations"]);
  // The file has every location, also those inside collapsed rows of the tree.
  expect(locations.rows.length).toBeGreaterThanOrEqual(await page.getByRole("group").count());
  expect(locations.rows[0]![3]).toBeNull();
  noErrors();
});

test("parties list in the company settings exports with its role filter", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page, "admin@navkar.demo");
  await page.getByRole("link", { name: "Company settings" }).click();
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Parties" }).click();
  await expect(page.getByRole("row", { name: "Navkar Infra Builders" })).toBeVisible();
  await page.getByRole("tab", { name: "Customers" }).click();
  await expect(page.getByRole("row", { name: "Navkar Infra Builders" })).toHaveCount(0);
  const customers = await page.locator("tbody tr").count();
  await page.screenshot({ path: "test-results/exports-parties.png", fullPage: true });
  const parties = await download(page, () => exportButton(page).click());
  expect(parties.name).toBe("navkar-parties.xlsx");
  expect(parties.header).toEqual(["Name", "Roles", "GSTIN", "Legal name", "Trade name", "Address", "State", "GST status"]);
  expect(parties.rows.length).toBe(customers);
  expect(parties.rows.every((r) => r[1] === "Customer")).toBe(true);
  noErrors();
});

test("site engineer's exports have no money columns", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page, "site@navkar.demo");
  await pick(page, "Switch project", "Whitefield Residences");
  const nav = page.getByRole("complementary", { name: "Main navigation" });
  await nav.getByRole("link", { name: "BOQ", exact: true }).click();
  const boq = await download(page, () => boqExcel(page, "Export Excel"));
  expect(boq.header).toEqual(["Code", "BOQ item", "Description", "Category", "Unit", "Quantity", "Budget quantity", "Allocated", "Done", "Status"]);
  await nav.getByRole("link", { name: "Schedule", exact: true }).click();
  const schedule = await download(page, () => exportButton(page).click());
  expect(schedule.header).not.toContain("Value");
  // Viewing locations does not offer changing them.
  await nav.getByRole("link", { name: "Locations", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Add / })).toHaveCount(0);
  noErrors();
});
