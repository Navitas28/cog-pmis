import { expect, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { login, newProject, oneAtATime, pick, tileValue, uniqueCode, watchConsole } from "./helpers";

/**
 * Backlog B1: company and project settings. Each test puts back what it changed on the seeded data, because the
 * other specs run on the same stack.
 */

/** Opens a settings group by its name (one row of the settings screen). */
const setting = (page: Page, name: string) => page.getByRole("group", { name, exact: true });

async function openProject(page: Page, name: string, section: string) {
  await pick(page, "Switch project", name);
  await page.getByRole("link", { name: section, exact: true }).click();
}

async function save(page: Page, toast: string) {
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText(toast)).toBeVisible();
}

test("project manager moves the close day: the next period ends on the 25th", async ({ page }) => {
  const noErrors = watchConsole(page);
  const code = uniqueCode("SET");
  await login(page);
  await newProject(page, "Building", code, `E2E Settings ${code}`);

  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  const period = setting(page, "Period");
  await expect(period.getByText("Company setting", { exact: true })).toBeVisible();
  await period.getByLabel(/Use the company setting/).uncheck();
  await period.getByLabel("Close day").selectOption({ label: "25th" });
  await save(page, "Project settings saved");
  await expect(period.getByText("Set here")).toBeVisible();

  await page.getByRole("link", { name: "Period reviews" }).click();
  await expect(page.getByText("Monthly, closing on the 25th, as set in Settings.")).toBeVisible();
  await page.getByLabel("Start from the period containing").fill("2026-11-15");
  await page.getByRole("button", { name: "Open first period" }).click();
  await expect(page.getByText("26 Oct to 25 Nov 2026 opened with targets proposed from the plan")).toBeVisible();

  // The settings screen shows when the next period runs.
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page.getByText(/The next period is 26 Nov to 25 Dec 2026/)).toBeVisible();
  noErrors();
});

test("project manager raises the AI variance flag on one project; the flag follows it", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page);
  await openProject(page, "Whitefield Residences", "AI observations");
  const toCheck = tileValue(page, "Locations to check");
  await expect(toCheck).not.toHaveText("0");

  await page.getByRole("link", { name: "Settings", exact: true }).click();
  const flag = setting(page, "Variance flag");
  await flag.getByLabel(/Use the company setting/).uncheck();
  await flag.getByRole("spinbutton").fill("100");
  await save(page, "Project settings saved");

  await page.getByRole("link", { name: "AI observations", exact: true }).click();
  await expect(toCheck).toHaveText("0");
  await expect(page.getByText("Reported and AI differ by 100 pts or more")).toBeVisible();

  // The road project keeps the company default.
  await openProject(page, "SH-17 Widening, km 0 to 24", "AI observations");
  await expect(page.getByText("Reported and AI differ by 10 pts or more")).toBeVisible();

  // Put the building project back on the company setting.
  await openProject(page, "Whitefield Residences", "Settings");
  await flag.getByLabel(/Use the company setting/).check();
  await save(page, "Project settings saved");
  await expect(flag.getByText("Company setting", { exact: true })).toBeVisible();
  noErrors();
});

test("admin adds a variance reason; the period review offers it", async ({ page }) => {
  // Company settings change here and in the home layout spec; a save from another test would reload this form.
  await oneAtATime("tenant-settings", async () => {
    const noErrors = watchConsole(page);
    await login(page, "admin@navkar.demo");
    await page.getByRole("link", { name: "Company settings" }).click();
    await expect(page.getByRole("heading", { name: "Company settings" })).toBeVisible();
    const reasons = setting(page, "Variance reasons");
    await reasons.getByLabel(/Use the built-in default/).uncheck();
    await reasons.getByRole("button", { name: "Add a reason" }).click();
    await reasons.getByLabel("Reason 6").fill("Monsoon rain");
    await save(page, "Company settings saved");
    await expect(reasons.getByText("Set here")).toBeVisible();

    await openProject(page, "SH-17 Widening, km 0 to 24", "Period reviews");
    // The closed period is the older of the two seeded ones.
    await page.getByRole("combobox", { name: "Period", exact: true }).click();
    await page.getByRole("option").nth(1).click();
    await page.getByRole("button", { name: "Record reason" }).first().click();
    const select = page.getByRole("dialog").getByLabel("Reason");
    await expect(select.getByRole("option", { name: "Monsoon rain" })).toBeAttached();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();

    // Back to the built-in reasons.
    await page.getByRole("link", { name: "Company settings" }).click();
    await reasons.getByLabel(/Use the built-in default/).check();
    await save(page, "Company settings saved");
    noErrors();
  });
});

test("admin stops overdue reminders going by email; the setting saves and goes back", async ({ page }) => {
  // Company settings change here, in the variance reason test and in other specs; a save from another test would reload this form.
  await oneAtATime("tenant-settings", async () => {
    const noErrors = watchConsole(page);
    await login(page, "admin@navkar.demo");
    await page.getByRole("link", { name: "Company settings" }).click();
    const email = setting(page, "By email");
    await expect(email.getByText("Mentions, New tasks, Overdue task reminders")).toBeVisible();
    await email.getByLabel(/Use the built-in default/).uncheck();
    await email.getByLabel("Overdue task reminders", { exact: true }).uncheck();
    await email.screenshot({ path: test.info().outputPath("notification-email-setting.png") });
    await save(page, "Company settings saved");
    await page.reload();
    await expect(setting(page, "By email").getByLabel("Overdue task reminders", { exact: true })).not.toBeChecked();
    await expect(setting(page, "By email").getByLabel("Mentions", { exact: true })).toBeChecked();

    await setting(page, "By email").getByLabel(/Use the built-in default/).check();
    await save(page, "Company settings saved");
    noErrors();
  });
});

test("project manager sets month-first text dates; the schedule import reads them so", async ({ page }) => {
  // A project setting, not the company one: other specs import schedules in parallel and must keep day-first dates.
  const noErrors = watchConsole(page);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Plan");
  ws.addRow(["WBS", "Activity", "Start", "Finish"]);
  ws.addRow(["S1", "Mobilise", "10/21/2026", "11/03/2026"]);
  const file = { name: "us-dates.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(await wb.xlsx.writeBuffer()) };

  await login(page);
  await openProject(page, "Whitefield Residences", "Settings");
  const dates = setting(page, "Text dates");
  await dates.getByLabel(/Use the company setting/).uncheck();
  await dates.getByRole("tab", { name: /Month first/ }).click();
  await save(page, "Project settings saved");

  // Checked only: nothing is imported into the seeded project.
  await page.getByRole("link", { name: "Schedule", exact: true }).click();
  await page.getByRole("button", { name: "Import schedule" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.locator('input[type="file"]').setInputFiles(file);
  // The mapping step shows the text of the file; the check shows the dates it was read as.
  await expect(dialog.getByRole("cell", { name: "10/21/2026" })).toBeVisible();
  await dialog.getByRole("button", { name: "Check rows" }).click();
  const row = dialog.getByRole("row", { name: "Row 2" });
  await expect(row.getByRole("cell", { name: "21 Oct 2026" })).toBeVisible();
  await expect(row.getByRole("cell", { name: "3 Nov 2026" })).toBeVisible();
  await expect(tileValue(page, "Errors")).toHaveText("0");
  await page.keyboard.press("Escape");

  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await dates.getByLabel(/Use the company setting/).check();
  await save(page, "Project settings saved");
  noErrors();
});
