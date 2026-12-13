import { type Browser, expect, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { boqExcel, login, oneAtATime, pick, tileValue, watchConsole } from "./helpers";

/**
 * Backlog C2: variations (ADR 0012) on the seeded building project, which has V-001 approved and V-002 waiting.
 * pm@navkar.demo raises and submits; qs@navkar.demo (the other project manager) approves.
 * Serial: later tests build on the variations of earlier ones.
 */
test.describe.configure({ mode: "serial" });

async function as(browser: Browser, email: string) {
  const page = await browser.newPage();
  const noErrors = watchConsole(page);
  await login(page, email);
  await pick(page, "Switch project", "Whitefield Residences");
  return { page, noErrors };
}

async function openBoq(page: Page) {
  await page.getByRole("link", { name: "BOQ", exact: true }).click();
  await expect(page.getByRole("heading", { name: "BOQ", exact: true })).toBeVisible();
}

/** A grid row, found by its code cell. */
async function gridRow(page: Page, code: string) {
  const row = page.locator(".ag-row", { has: page.getByRole("gridcell", { name: code, exact: true }) }).first();
  return { pinned: row, cells: row };
}

/** A BOQ row, after searching for its code (the grid only renders rows in view). */
async function boqRow(page: Page, code: string) {
  await page.getByPlaceholder("Search code or description").fill(code);
  return gridRow(page, code);
}

/** The approver opens the request from Approvals waiting on the home screen and approves. */
async function approveAs(browser: Browser, task: string) {
  const qs = await as(browser, "qs@navkar.demo");
  await qs.page.getByRole("link", { name: "Portfolio", exact: true }).click();
  await qs.page.getByRole("list", { name: "Approvals waiting" }).getByRole("listitem", { name: task }).getByRole("link", { name: /^Review/ }).click();
  // An approved variation changes the BOQ, which approvals.spec.ts submits for approval meanwhile: one at a time.
  await oneAtATime("whitefield-boq", async () => {
    await qs.page.getByRole("button", { name: "Approve" }).click();
    await expect(qs.page.getByText("Approved by Meera Iyer", { exact: false })).toBeVisible();
  });
  qs.noErrors();
  await qs.page.close();
}

test("the raise form starts empty, shows the effect as it is filled in, and fixes only what the start fixes", async ({ browser }, info) => {
  const pm = await as(browser, "pm@navkar.demo");
  await openBoq(pm.page);
  const row = await boqRow(pm.page, "2.1");
  await row.pinned.getByRole("checkbox").first().check();
  await pm.page.getByRole("button", { name: "Raise variation" }).click();
  const dialog = pm.page.getByRole("dialog");
  const effect = dialog.getByRole("status", { name: "Effect of this line" });
  // Started on a row: the item is fixed, the kind of change is still a choice. No quantity is assumed.
  await expect(dialog.getByLabel("Line started from")).toContainText("2.1 PCC M10 below foundations");
  await expect(dialog.getByRole("combobox", { name: "BOQ item" })).toHaveCount(0);
  await expect(dialog.getByRole("combobox", { name: "Change" }).locator("option")).toHaveText(["Quantity change", "Rate change", "Cancel item"]);
  const quantity = dialog.getByRole("spinbutton", { name: /^New quantity/ });
  await expect(quantity).toHaveValue("");
  await expect(effect).toHaveText("Enter the new quantity");
  await quantity.fill("520");
  await expect(effect).toHaveText("The new quantity is the same as the current one");
  await quantity.fill("500.5");
  await expect(effect).toHaveText("520 m3 to 500.5 m3 (-19.5 m3, -₹1,09,200)");
  await quantity.fill("12.12345");
  await expect(effect).toHaveText("Enter a quantity such as 120 or 12.5, with at most 4 decimals");

  await dialog.getByRole("combobox", { name: "Change" }).selectOption("rate");
  await dialog.getByRole("spinbutton", { name: /^New rate/ }).fill("6000");
  await expect(effect).toHaveText("₹5,600.00 to ₹6,000.00 per m3 (+₹400.00 per m3, +₹2,08,000 over 520 m3)");
  await pm.page.screenshot({ path: info.outputPath("raise-rate-change.png") });
  await dialog.getByRole("button", { name: "Cancel" }).click();

  // From the variations list nothing is fixed: the change and the item are chosen.
  await pm.page.getByRole("link", { name: "Variations", exact: true }).click();
  await pm.page.getByRole("button", { name: "Raise variation" }).click();
  await expect(dialog.getByLabel("Line started from")).toHaveCount(0);
  await expect(effect).toHaveText("Choose an item");
  await dialog.getByRole("combobox", { name: "Change" }).selectOption("new_item");
  await dialog.getByLabel("Description").fill("Plinth protection, PCC 75 mm");
  await dialog.getByLabel("Unit").fill("m2");
  await dialog.getByRole("spinbutton", { name: /^Quantity/ }).fill("300");
  await dialog.getByRole("spinbutton", { name: /^Rate/ }).fill("450");
  await expect(effect).toHaveText("300 m2 at ₹450.00 per m2 (+₹1,35,000)");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  pm.noErrors();
  await pm.page.close();
});

test("editing quantity on a confirmed item offers a variation; approved, it changes current values but never the original", async ({ browser }, info) => {
  const pm = await as(browser, "pm@navkar.demo");
  await openBoq(pm.page);
  const pcc = (await boqRow(pm.page, "2.1")).cells;
  await pcc.locator('[col-id="quantity"]').dblclick();
  await pm.page.keyboard.press("ControlOrMeta+a");
  await pm.page.keyboard.type("560");
  await pm.page.keyboard.press("Enter");

  const dialog = pm.page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Raise variation" })).toBeVisible();
  // The edited item and the kind of change are fixed by the cell, shown read-only with the item as it stands.
  const fixed = dialog.getByRole("region", { name: "First line" }).getByLabel("Line started from");
  await expect(fixed).toContainText("Quantity change");
  await expect(fixed).toContainText("2.1 PCC M10 below foundations");
  await expect(fixed).toContainText("Now 520 m3 at ₹5,600.00 per m3. Fixed here: started from this BOQ row.");
  await expect(dialog.getByRole("combobox", { name: "Change" })).toHaveCount(0);
  await expect(dialog.getByRole("combobox", { name: "BOQ item" })).toHaveCount(0);
  await expect(dialog.getByRole("spinbutton", { name: /^New quantity/ })).toHaveValue("560");
  await expect(dialog.getByRole("status", { name: "Effect of this line" })).toHaveText("520 m3 to 560 m3 (+40 m3, +₹2,24,000)");
  // Nothing was saved: the grid still shows the confirmed quantity.
  await expect(pcc.locator('[col-id="quantity"]')).toHaveText("520");
  // Variation fields sit in their own section; the reason is chosen, never assumed.
  const header = dialog.getByRole("region", { name: "The variation" });
  await header.getByLabel("Title").fill("Deeper PCC below footings");
  await expect(header.getByRole("combobox", { name: "Reason" })).toHaveValue("");
  await expect(dialog.getByRole("button", { name: "Raise draft" })).toBeDisabled();
  await header.getByRole("combobox", { name: "Reason" }).selectOption({ label: "Site condition" });
  await header.getByRole("textbox", { name: /^Customer reference/ }).fill("SD/VO/003");
  await dialog.getByRole("textbox", { name: /^Line note/ }).fill("Soft strata found at 1.2 m");
  await pm.page.screenshot({ path: info.outputPath("raise-variation.png") });
  await dialog.getByRole("button", { name: "Raise draft" }).click();

  await expect(pm.page.getByRole("heading", { name: "Variation V-003" })).toBeVisible();
  await expect(pm.page.getByText("SD/VO/003", { exact: true })).toBeVisible();
  await expect(pm.page.getByRole("row", { name: "Quantity change 2.1" })).toContainText("Soft strata found at 1.2 m");
  await pm.page.getByRole("button", { name: "Add line" }).click();
  const add = pm.page.getByRole("dialog");
  await add.getByLabel("Change").selectOption("new_item");
  await add.getByLabel("Group").selectOption({ label: "2 Concrete works" });
  await add.getByLabel("Description").fill("Plinth protection, PCC 75 mm");
  await add.getByLabel("Unit").fill("m2");
  await add.getByLabel("Quantity").fill("300");
  await add.getByLabel("Rate").fill("450");
  await add.getByRole("button", { name: "Add line" }).click();
  await expect(pm.page.getByRole("row", { name: "New item 2.5" })).toBeVisible();
  // 40 m3 at 5,600 and 300 m2 at 450.
  await expect(tileValue(pm.page, "Proposed change")).toHaveText("+₹3,59,000");
  await pm.page.screenshot({ path: info.outputPath("variation-draft.png"), fullPage: true });

  await pm.page.getByRole("button", { name: "Submit for approval" }).click();
  await pm.page.getByRole("dialog").getByRole("button", { name: "Submit" }).click();
  await expect(pm.page.getByRole("status").filter({ hasText: "Waiting for approval" })).toBeVisible();
  pm.noErrors();

  await approveAs(browser, "Variation V-003: Deeper PCC below footings");

  await pm.page.reload();
  await expect(pm.page.getByRole("row", { name: "Quantity change 2.1" }).getByText("Approved")).toBeVisible();
  await pm.page.getByRole("link", { name: "Variations", exact: true }).click();
  await expect(pm.page.getByRole("row", { name: /V-003 Deeper PCC below footings/ }).getByText("Approved")).toBeVisible();
  await expect(tileValue(pm.page, "Approved variations")).toHaveText(/^\+₹19\.1\d L$/);
  await pm.page.screenshot({ path: info.outputPath("variations-list.png"), fullPage: true });

  await openBoq(pm.page);
  await expect((await boqRow(pm.page, "2.1")).cells.locator('[col-id="quantity"]')).toHaveText("560");
  await expect((await boqRow(pm.page, "2.5")).cells.locator('[col-id="status"]')).toContainText("Confirmed");
  await expect((await boqRow(pm.page, "2.5")).cells.locator('[col-id="status"]')).toContainText("NT");

  await pm.page.getByRole("link", { name: "Item position", exact: true }).click();
  await pm.page.getByLabel("Search").fill("PCC M10");
  const row = pm.page.locator(".ag-row", { hasText: "PCC M10 below" }).first();
  await expect(row.locator('[col-id="original"]')).toHaveText("520");
  await expect(row.locator('[col-id="varied"]')).toHaveText("+40");
  await expect(row.locator('[col-id="current"]')).toHaveText("560");
  pm.noErrors();
  await pm.page.close();
});

test("cancels a confirmed item through a variation; it shows as Cancelled and is never deleted", async ({ browser }) => {
  const pm = await as(browser, "pm@navkar.demo");
  await openBoq(pm.page);
  const row = await boqRow(pm.page, "2.5");
  await row.pinned.getByRole("checkbox").first().check();
  await pm.page.getByRole("button", { name: "Cancel item" }).click();
  const dialog = pm.page.getByRole("dialog");
  await expect(dialog.getByText("2.5 leaves the contract once approved")).toBeVisible();
  await expect(dialog.getByLabel("Line started from")).toContainText("Cancel item");
  // 300 m2 at 450 leaves the contract.
  await expect(dialog.getByRole("status", { name: "Effect of this line" })).toHaveText("300 m2 to 0 m2 (-300 m2, -₹1,35,000)");
  await dialog.getByLabel("Title").fill("Plinth protection by the landscaping contractor");
  await dialog.getByRole("combobox", { name: "Reason" }).selectOption({ label: "Customer instruction" });
  await dialog.getByRole("button", { name: "Raise draft" }).click();
  await expect(pm.page.getByRole("heading", { name: "Variation V-004" })).toBeVisible();
  await pm.page.getByRole("button", { name: "Submit for approval" }).click();
  await pm.page.getByRole("dialog").getByRole("button", { name: "Submit" }).click();
  await expect(pm.page.getByRole("status").filter({ hasText: "Waiting for approval" })).toBeVisible();
  pm.noErrors();

  await approveAs(browser, "Variation V-004: Plinth protection by the landscaping contractor");

  await openBoq(pm.page);
  const cancelled = (await boqRow(pm.page, "2.5")).cells;
  await expect(cancelled.locator('[col-id="status"]')).toContainText("Cancelled");
  await expect(cancelled.locator('[col-id="quantity"]')).toHaveText("0");
  pm.noErrors();
  await pm.page.close();
});

test("re-importing the confirmed BOQ with changed quantities creates a draft variation instead of overwriting", async ({ browser }, info) => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("BOQ");
  ws.addRow(["Item No", "Description", "Unit", "Quantity", "Rate"]);
  ws.addRow(["1", "Earthwork"]);
  ws.addRow(["1.1", "Excavation for foundations"]);
  ws.addRow(["1.1.1", "Excavation in ordinary soil", "m3", 9500, 285]);
  ws.addRow(["1.1.2", "Excavation in hard rock", "m3", 2750, 1150]);
  ws.addRow(["1.2", "Backfilling with excavated earth", "m3", 3800, 195]);
  const file = Buffer.from(await wb.xlsx.writeBuffer());

  const pm = await as(browser, "pm@navkar.demo");
  // A BOQ waiting for approval refuses imports, and approvals.spec.ts submits this one: one at a time.
  await oneAtATime("whitefield-boq", async () => {
    await openBoq(pm.page);
    await boqExcel(pm.page, "Import BOQ items");
    await pm.page.locator('input[type="file"]').setInputFiles({ name: "boq-rev-2.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: file });
    await pm.page.getByRole("button", { name: "Check rows" }).click();
    // Each changed row says its change goes to a draft variation; nothing on the contract is written.
    await expect(pm.page.getByRole("row", { name: "Row 4" })).toContainText("On the confirmed contract: the quantity change of +300 goes to a draft variation.");
    await expect(pm.page.getByRole("row", { name: "Row 6" })).toContainText("On the confirmed contract: the new rate 195 goes to a draft variation.");
    await pm.page.screenshot({ path: info.outputPath("import-confirmed.png") });
    await pm.page.getByRole("button", { name: "Import 2 rows" }).click();
    await expect(pm.page.getByText("Imported: 0 new, 2 updated, 3 unchanged.")).toBeVisible();
  });

  await pm.page.getByRole("link", { name: "Variations", exact: true }).click();
  await pm.page.getByRole("row", { name: /V-005 Changes from boq-rev-2\.xlsx/ }).getByRole("link", { name: "V-005" }).click();
  await expect(pm.page.getByRole("heading", { name: "Variation V-005" })).toBeVisible();
  await expect(pm.page.getByRole("row", { name: "Quantity change 1.1.1" })).toContainText("+300 m3");
  await expect(pm.page.getByRole("row", { name: "Rate change 1.2" })).toContainText("₹195 per m3");
  await expect(pm.page.getByText("Draft", { exact: true }).first()).toBeVisible();
  await openBoq(pm.page);
  await expect((await boqRow(pm.page, "1.1.1")).cells.locator('[col-id="quantity"]')).toHaveText("9,200");
  pm.noErrors();
  await pm.page.close();
});

test("work placed ahead of a pending variation is flagged in the item position view", async ({ browser }, info) => {
  const pm = await as(browser, "pm@navkar.demo");
  await pm.page.getByRole("link", { name: "Item position", exact: true }).click();
  await pm.page.getByLabel("Search").fill("Internal plaster");
  const row = pm.page.locator(".ag-row", { hasText: "Internal plaster" }).first();
  await expect(row.locator('[col-id="varied"]')).toContainText("+2,400 pending");
  await expect(row.locator('[col-id="allocated"]')).toContainText("600 ahead of approval");
  await pm.page.screenshot({ path: info.outputPath("item-position-ahead.png") });
  pm.noErrors();
  await pm.page.close();
});
