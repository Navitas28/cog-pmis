import { expect, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { rmSync, writeFileSync } from "node:fs";
import { Client } from "pg";
import { gstinCheckChar } from "@pmis/shared";
import { QUOTA_FLAG } from "./fake-gst-provider.mjs";
import { login, uniqueCode } from "./helpers";

/**
 * The background fetch of GST details after a party import (ADR 0035, issue 19), through the screens: a file over the
 * check's 200 GSTINs imports in one go and the rest turn from Pending to Done by themselves; the importer is told; the
 * import reverts; a used-up plan leaves parties Pending, and a pending or failed vendor can still be picked in the
 * order stage, labelled "GST not checked yet".
 * The provider is the stand-in loaded into the API (e2e/fake-gst-provider.mjs, playwright.config.ts): GSTINs starting 11
 * are registrations, the others unknown, and the flag file QUOTA_FLAG uses the plan up. A used-up plan starts a six-hour
 * cooldown (a database row), which no test in this stack waits out, so the test of the plan runs last.
 */
test.describe.configure({ mode: "serial" });

const DATABASE_URL = `postgres://pmis:pmis@localhost:5440/${process.env.E2E_DATABASE || "pmis_e2e"}`;

async function xlsx(rows: (string | null)[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Data");
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** A GSTIN the stand-in knows (state code 11) with a correct check character. */
const gstin = (serial: number, pan = "AAPFU") => {
  const first14 = `11${pan}${String(serial).padStart(4, "0")}F1Z`;
  return first14 + gstinCheckChar(first14);
};

async function openParties(page: Page) {
  await login(page, "admin@navkar.demo");
  await page.getByRole("link", { name: "Company settings" }).click();
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Parties" }).click();
}

async function upload(page: Page, rows: (string | null)[][]) {
  await page.getByRole("button", { name: "Import Excel" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator('input[type="file"]').setInputFiles({ name: "vendors.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: await xlsx(rows) });
  await expect(dialog.getByText("First rows of the file")).toBeVisible();
  return dialog;
}

const tag = uniqueCode("G");

test.beforeAll(() => rmSync(QUOTA_FLAG, { force: true }));
test.afterAll(async () => {
  rmSync(QUOTA_FLAG, { force: true });
  const db = new Client({ connectionString: DATABASE_URL });
  await db.connect();
  await db.query(`delete from parties where name like $1`, [`${tag}%`]);
  await db.end();
});

test("a file of 250 GSTINs imports in one go, the rest are fetched in the background, the importer is told and the import reverts", async ({ page }) => {
  test.setTimeout(240_000);
  await openParties(page);
  const rows = Array.from({ length: 250 }, (_, i) => [`${tag} Big ${String(i).padStart(3, "0")}`, "Vendor", gstin(100 + i)]);
  const dialog = await upload(page, [["Company name", "Roles", "GSTIN"], ...rows]);
  await dialog.getByRole("button", { name: "Check rows" }).click();
  // The check looked up 200; the 50 others are said to be fetched after the import.
  await expect(dialog.getByText(/50 GSTINs will be fetched after the import/)).toBeVisible({ timeout: 120_000 });
  await page.screenshot({ path: "test-results/party-gst-preview.png" });
  await dialog.getByRole("button", { name: /^Import 250 rows/ }).click();
  await expect(page.getByText(/Imported: 250 new/)).toBeVisible({ timeout: 60_000 });

  // Some rows wait for the fetch (each answer takes 300 ms), then they turn Done by themselves.
  await page.getByPlaceholder(/Search/).fill(`${tag} Big`);
  const pending = page.getByRole("row").filter({ hasText: "Pending" });
  await expect(pending.first()).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: "test-results/party-gst-pending.png" });
  await expect(page.getByRole("row").filter({ hasText: "Done" })).toHaveCount(250, { timeout: 90_000 });
  await expect(pending).toHaveCount(0);
  await expect(page.getByRole("row", { name: new RegExp(`${tag} Big 249`) })).toContainText(`E2E LEGAL ${rows[249]![2]}`);
  await page.screenshot({ path: "test-results/party-gst-done.png" });

  // The person who imported is told, once.
  await page.goto("/notifications");
  await expect(page.getByText("GST details fetched for 50 parties")).toHaveCount(1);

  // The job's work does not stop the revert.
  await page.getByRole("link", { name: "Company settings" }).click();
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Parties" }).click();
  await page.getByRole("link", { name: "Import log" }).click();
  const log = page.getByRole("table", { name: "Imports" });
  // Other files are imported by other specs at the same time, so the row is found by what it did, not by its place.
  await log.getByRole("row").filter({ hasText: "250 new" }).getByRole("button", { name: "Revert" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revert import" }).click();
  await expect(page.getByText(/reverted: 250 removed, 0 restored/)).toBeVisible({ timeout: 60_000 });
});

test("with the plan used up, parties stay Pending, a failed one shows Failed, and both can still be picked for an order, labelled", async ({ page }) => {
  test.setTimeout(120_000);
  writeFileSync(QUOTA_FLAG, "used up");
  await openParties(page);
  const names = [`${tag} Quota A`, `${tag} Quota B`];
  const dialog = await upload(page, [["Company name", "Roles", "GSTIN"], [names[0]!, "Vendor", gstin(900)], [names[1]!, "Vendor", gstin(901)]]);
  await dialog.getByRole("button", { name: "Check rows" }).click();
  await expect(dialog.getByText(/limit for this plan is used up\. 2 GSTINs will be fetched after the import/)).toBeVisible({ timeout: 30_000 });
  await dialog.getByRole("button", { name: /^Import 2 rows/ }).click();
  await expect(page.getByText(/Imported: 2 new/)).toBeVisible();
  await page.getByPlaceholder(/Search/).fill(`${tag} Quota`);
  await expect(page.getByRole("row", { name: new RegExp(names[0]!) })).toContainText("Pending");
  await expect(page.getByRole("row", { name: new RegExp(names[1]!) })).toContainText("Pending");
  // The job runs, is refused, and leaves them pending.
  await page.waitForTimeout(4_000);
  await page.reload();
  await page.getByPlaceholder(/Search/).fill(`${tag} Quota`);
  await expect(page.getByRole("row", { name: new RegExp(names[0]!) })).toContainText("Pending");

  // A party the job gave up on (three tries that said nothing about its GSTIN) shows Failed.
  const db = new Client({ connectionString: DATABASE_URL });
  await db.connect();
  await db.query(`update parties set gst_lookup_state = 'failed' where name = $1`, [names[1]]);
  await db.end();
  await page.reload();
  await page.getByPlaceholder(/Search/).fill(`${tag} Quota`);
  await expect(page.getByRole("row", { name: new RegExp(names[1]!) })).toContainText("Failed");
  await page.screenshot({ path: "test-results/party-gst-states.png" });

  // Both can be picked in the order stage, with the label.
  const projects = (await (await page.request.get("/api/v1/projects")).json()) as { id: string }[];
  await page.goto(`/projects/${projects[0]!.id}/order?tab=orders`);
  await page.getByRole("button", { name: /^New /i }).first().click();
  const vendor = page.getByRole("dialog").getByRole("combobox").first();
  await expect(vendor.locator("option", { hasText: `${names[0]} (GST not checked yet)` })).toHaveCount(1);
  await expect(vendor.locator("option", { hasText: `${names[1]} (GST not checked yet)` })).toHaveCount(1);
  await vendor.selectOption({ label: `${names[0]} (GST not checked yet)` });
  await expect(vendor).toHaveValue(/.+/);
  await expect(vendor.locator("option:checked")).toHaveText(`${names[0]} (GST not checked yet)`);
  await page.screenshot({ path: "test-results/party-gst-picker.png" });
});
