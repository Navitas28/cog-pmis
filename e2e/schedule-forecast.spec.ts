import { expect, type Page, test } from "@playwright/test";
import { buildingTower, importBoq, importScheduleAndFreeze, login, newProject, oneAtATime, pick, spread, tileValue, uniqueCode, watchConsole } from "./helpers";

/**
 * Backlog C4: schedule calculation (ADR 0014). The sample programme starts in September 2026, so by now most of it
 * is late: work not started is projected from today, and recording progress moves the forecast.
 * The tests run in order on one project and put back the company settings they change.
 */
test.describe.configure({ mode: "serial" });

const code = uniqueCode("FCT");
const projectName = `E2E Forecast ${code}`;
const activity = (page: Page, name: string) => page.getByRole("row", { name, exact: true });
/** The projected dates cell of an activity row: its first line. */
const projected = (page: Page, name: string) => activity(page, name).getByRole("cell").nth(1);

test("record progress late: the activity, its successors and the project finish move; the critical path shows", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page);
  await newProject(page, "Building", code, projectName);
  await buildingTower(page);
  await importBoq(page, "sample-building-boq.xlsx");
  await spread(page, "2.2", "      Tower 1", "Floor");
  await spread(page, "2.3", "      Tower 1", "Floor");
  await importScheduleAndFreeze(page, "sample-building-schedule.xlsx", 21);

  await expect(page.getByText(/Projected from progress on the Six-day week calendar/)).toBeVisible();
  // Nothing recorded yet: Floor 1 structure waits for the excavation, which can only start today.
  await expect(activity(page, "Floor 1 structure")).toContainText(/\d+ days late/);
  const before = {
    floor1: await projected(page, "Floor 1 structure").innerText(),
    floor2: await projected(page, "Floor 2 structure").innerText(),
    finish: await tileValue(page, "Projected finish").innerText(),
  };
  await expect(tileValue(page, "Projected finish")).toHaveClass(/text-warn/);
  await expect(page.getByText(/days after the baseline/)).toBeVisible();
  await page.locator("table").screenshot({ path: "test-results/schedule-forecast-before.png" });
  // On a 1366 px laptop screen every activity name of the sample programme is read in full, not cut to "Site works an...".
  await page.setViewportSize({ width: 1366, height: 768 });
  const names = page.getByRole("button", { name: /^Details of / });
  await expect(names).toHaveCount(21);
  for (const name of await names.all()) expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), await name.innerText()).toBe(true);

  // Record Floor 1 structure progress today, long after its planned start.
  await page.getByRole("link", { name: "Progress" }).click();
  const row = (name: string) => page.getByRole("group", { name, exact: true });
  await row("Tower 1").getByRole("button", { name: "Expand" }).click();
  await row("Floor 1").hover();
  await row("Floor 1").getByRole("button", { name: "Record progress at Floor 1" }).click();
  await page.getByRole("listitem", { name: /^2\.2 / }).getByLabel("Stage reached").selectOption({ label: "Started (50%)" });
  await page.getByLabel("Quantity done for 2.3").fill("12.5");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/Progress update saved/)).toBeVisible();

  await page.getByRole("link", { name: "Schedule" }).click();
  // The activity started today: its start is actual, and it, its successor and the project finish all move.
  await expect(projected(page, "Floor 1 structure")).not.toHaveText(before.floor1);
  await expect(projected(page, "Floor 2 structure")).not.toHaveText(before.floor2);
  await expect(tileValue(page, "Projected finish")).not.toHaveText(before.finish);

  // Critical activities only.
  await page.getByRole("tab", { name: /^Critical \d+$/ }).click();
  const rows = page.locator("tbody tr");
  await expect(rows.first()).toBeVisible();
  const count = await rows.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) await expect(rows.nth(i).getByText("Critical", { exact: true })).toBeVisible();
  await expect(rows.first().getByTestId("projected-bar")).toHaveClass(/bg-red-500/);
  await page.getByRole("tab", { name: /^All \d+$/ }).click();
  await page.locator("table").screenshot({ path: "test-results/schedule-forecast-after.png" });
  await page.getByRole("tab", { name: /^All \d+$/ }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/schedule-forecast-card.png" });
  noErrors();
});

test("a project picks a company calendar; the forecast follows it", async ({ page }) => {
  // Company settings change here and in other specs; a save from another test would reload the form.
  await oneAtATime("tenant-settings", async () => {
    const noErrors = watchConsole(page);
    const setting = (name: string) => page.getByRole("group", { name, exact: true });
    const save = async (toast: string) => {
      // A message of an earlier save stays a few seconds; gone first, the one seen after the click is this save's.
      await expect(page.getByText(toast)).toHaveCount(0);
      await page.getByRole("button", { name: "Save settings" }).click();
      await expect(page.getByText(toast)).toBeVisible();
    };

    // The admin adds a seven-day calendar next to the default six-day week.
    await login(page, "admin@navkar.demo");
    await page.getByRole("link", { name: "Company settings" }).click();
    const calendars = setting("Calendars");
    await expect(calendars.getByLabel("Calendar name").first()).toHaveValue("Six-day week");
    await expect(calendars.getByLabel("Holiday 1 name").first()).toHaveValue("Republic Day");
    // A schedule import may have added the calendar of its file already: add after whatever the company keeps.
    const builtIn = await calendars.getByLabel(/Use the built-in default/).isChecked();
    await calendars.getByLabel(/Use the built-in default/).uncheck();
    const kept = await calendars.getByRole("group", { name: /^Calendar \d+$/ }).count();
    await calendars.getByRole("button", { name: "Add a calendar" }).click();
    const added = calendars.getByRole("group", { name: `Calendar ${kept + 1}`, exact: true });
    await added.getByLabel("Calendar name").fill("Seven-day week");
    await added.getByRole("button", { name: "Sun" }).click();
    await expect(added.getByRole("button", { name: "Sun" })).toHaveAttribute("aria-pressed", "true");
    await calendars.screenshot({ path: "test-results/schedule-forecast-calendars.png" });
    await save("Company settings saved");

    // The project manager moves the project onto it.
    await login(page);
    await pick(page, "Switch project", projectName);
    await page.getByRole("link", { name: "Schedule", exact: true }).click();
    const sixDay = await tileValue(page, "Projected finish").innerText();
    await page.getByRole("link", { name: "Project settings", exact: true }).click();
    await setting("Calendar").getByLabel(/Use the company setting/).uncheck();
    await setting("Calendar").getByLabel("Calendar", { exact: true }).selectOption({ label: "Seven-day week" });
    await save("Project settings saved");
    await page.getByRole("link", { name: "Schedule", exact: true }).click();
    await expect(page.getByText(/Projected from progress on the Seven-day week calendar/)).toBeVisible();
    // Working on Sundays too, the remaining work finishes sooner.
    await expect(tileValue(page, "Projected finish")).not.toHaveText(sixDay);

    // Put the company calendars back: the project first, then the company list.
    await page.getByRole("link", { name: "Project settings", exact: true }).click();
    await setting("Calendar").getByLabel(/Use the company setting/).check();
    await save("Project settings saved");
    await login(page, "admin@navkar.demo");
    await page.getByRole("link", { name: "Company settings" }).click();
    if (builtIn) await setting("Calendars").getByLabel(/Use the built-in default/).check();
    else await setting("Calendars").getByRole("button", { name: "Remove Seven-day week" }).click();
    await save("Company settings saved");
    noErrors();
  });
});
