import { expect, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { readFile } from "node:fs/promises";
import { boqExcel, login, pick, tileValue, watchConsole } from "./helpers";

/**
 * Backlog E2 (ADR 0019): roles managed in the company settings, and a role that sees no money.
 * The seed has a custom "Planning engineer" role without money for planner@navkar.demo. Each test puts back what it
 * changed, because the other specs run on the same stack.
 */

test("admin creates a role without cost access, assigns it, and deletes it again", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page, "admin@navkar.demo");
  await page.getByRole("link", { name: "Company settings" }).click();
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Roles" }).click();

  // The system roles and the seeded custom role.
  for (const name of ["Admin", "Project manager", "Site engineer", "Planning engineer"]) await expect(page.getByRole("link", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Planning engineer", exact: true })).toContainText("no rates or amounts");
  await page.screenshot({ path: "test-results/roles-list.png", fullPage: true });

  // The admin role cannot change.
  await page.getByRole("link", { name: "Admin", exact: true }).click();
  await expect(page.getByText(/always has every permission/)).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "View BOQ" })).toBeDisabled();
  await page.getByRole("link", { name: "All roles" }).click();

  await page.getByRole("button", { name: "New role" }).click();
  await page.getByLabel("Name").fill("Quantity checker");
  await page.getByLabel("Description").fill("Checks quantities on site, no money");
  for (const box of ["View Projects", "View BOQ", "Export BOQ", "Create Measurement book", "View Progress updates"]) await page.getByRole("checkbox", { name: box, exact: true }).check();
  // Any action brings view with it.
  await expect(page.getByRole("checkbox", { name: "View Measurement book" })).toBeChecked();
  for (const tag of ["Contract rates and amounts", "Budget and cost", "Margin"]) await expect(page.getByRole("checkbox", { name: tag })).not.toBeChecked();
  await page.screenshot({ path: "test-results/role-edit.png", fullPage: true });
  await page.getByRole("button", { name: "Create role" }).click();
  await expect(page.getByText("Quantity checker saved")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Quantity checker" })).toBeVisible();

  // Give it to the planning engineer, then back.
  await page.getByRole("link", { name: "All roles" }).click();
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Users" }).click();
  const roleOf = page.getByLabel("Role of Kavya Nair");
  await expect(roleOf).toHaveValue("planning_engineer");
  // Nobody changes their own role, admins included.
  await expect(page.getByRole("combobox", { name: "Role of Anita Rao" })).toHaveCount(0);
  await expect(page.getByLabel(/^Role of Anita Rao: Admin\. Nobody changes their own role$/)).toBeVisible();
  await page.screenshot({ path: "test-results/users.png", fullPage: true });
  await roleOf.selectOption({ label: "Quantity checker" });
  await expect(page.getByText("Kavya Nair is now quantity checker")).toBeVisible();
  // The users screen names the new role; deleting a role someone has is refused (API test), so put it back first.
  await expect(page.getByLabel("Role of Kavya Nair")).toHaveValue("quantity_checker");
  await page.getByLabel("Role of Kavya Nair").selectOption({ label: "Planning engineer" });
  await expect(page.getByText("Kavya Nair is now planning engineer")).toBeVisible();
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Roles" }).click();
  await page.getByRole("link", { name: "Quantity checker", exact: true }).click();
  await page.getByRole("button", { name: "Delete role" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete role" }).click();
  await expect(page.getByText("Quantity checker deleted")).toBeVisible();
  await expect(page.getByRole("link", { name: "Quantity checker", exact: true })).toHaveCount(0);
  noErrors();
});

test("a planning engineer sees quantities but no rates or amounts, in screens, the Excel export and reports", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page, "planner@navkar.demo");
  await expect(page.getByText("Your projects")).toBeVisible();
  await expect(page.getByText("Contract value")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New project" })).toHaveCount(0);
  // Company settings open read-only: the role views them but changes none.
  await expect(page.getByRole("link", { name: "Company settings" })).toBeVisible();
  await page.screenshot({ path: "test-results/planner-portfolio.png", fullPage: true });

  await pick(page, "Switch project", "Whitefield Residences");
  await expect(page.getByText("Contract value")).toHaveCount(0);
  await expect(page.getByText("Planned by today")).toBeVisible();
  const nav = page.getByRole("complementary", { name: "Main navigation" });
  await expect(nav.getByRole("link", { name: "Running bills" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Cash forecast" })).toHaveCount(0);
  await page.screenshot({ path: "test-results/planner-overview.png", fullPage: true });

  await nav.getByRole("link", { name: "BOQ", exact: true }).click();
  await expect(page.getByRole("columnheader", { name: "Quantity" })).toBeVisible();
  for (const col of ["Rate", "Amount", "Budget rate"]) await expect(page.getByRole("columnheader", { name: col, exact: true })).toHaveCount(0);
  await expect(page.getByText("BOQ value")).toHaveCount(0);
  // The Excel menu offers the export only: no imports without create on the BOQ.
  await page.getByRole("button", { name: "Excel", exact: true }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Export Excel"]);
  await page.keyboard.press("Escape");
  await page.screenshot({ path: "test-results/planner-boq.png", fullPage: true });

  const download = page.waitForEvent("download");
  await boqExcel(page, "Export Excel");
  const file = await (await download).path();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await readFile(file)) as unknown as ArrayBuffer);
  const header = (wb.worksheets[0]!.getRow(1).values as unknown[]).filter((v) => typeof v === "string");
  expect(header).toEqual(expect.arrayContaining(["Code", "Quantity"]));
  for (const col of ["Rate", "Amount", "Budget rate", "Budget amount"]) expect(header).not.toContain(col);

  await nav.getByRole("link", { name: "Period reviews" }).click();
  await page.getByRole("combobox", { name: "Period", exact: true }).click();
  await page.getByRole("option").filter({ hasText: "Closed" }).first().click();
  // Tiles count items instead of adding up their value.
  await expect(tileValue(page, "Achieved")).toHaveText(/^\d+ BOQ items?$/);
  await expect(page.getByRole("button", { name: "Customer report" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Internal report" })).toHaveCount(0);
  await page.screenshot({ path: "test-results/planner-periods.png", fullPage: true });

  // A screen that is all money says so, when reached by its address.
  await page.goto(page.url().replace(/\/periods.*$/, "/bills"));
  await expect(page.getByText("Running bills are amounts your role does not see")).toBeVisible();
  noErrors();
});
