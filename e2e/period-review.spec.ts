import { expect, test } from "@playwright/test";
import { buildingTower, importBoq, importScheduleAndFreeze, login, newProject, reportText, roadStretches, spread, tileValue, watchConsole, uniqueCode } from "./helpers";

/**
 * Day 5: period review on a building. Open the first period from the plan, adjust a target, record progress dated
 * inside it, close it into a frozen snapshot, review a variance into a recovery task, and check that task at the
 * next review and on the owner's home screen.
 */
test("building: target, close, variance review and recovery task", async ({ page }) => {
  test.setTimeout(150_000);
  const noErrors = watchConsole(page);
  const code = uniqueCode("BLD");
  await login(page);
  await newProject(page, "Building", code, `E2E Period ${code}`);
  const projectId = /projects\/([0-9a-f-]{36})/.exec(page.url())![1]!;
  const row = (name: string) => page.getByRole("group", { name, exact: true });
  await buildingTower(page);
  await importBoq(page, "sample-building-boq.xlsx");
  await spread(page, "2.2", "      Tower 1", "Floor");
  await spread(page, "2.3", "      Tower 1", "Floor");
  // The sample programme builds Floor 3's structure in November 2026.
  await importScheduleAndFreeze(page, "sample-building-schedule.xlsx", 21);

  // First period: the month of 15 November 2026, with targets proposed from the plan.
  await page.getByRole("link", { name: "Period reviews" }).click();
  await expect(page.getByText("No periods yet")).toBeVisible();
  await page.getByLabel("Start from the period containing").fill("2026-11-15");
  await page.getByRole("button", { name: "Open first period" }).click();
  await expect(page.getByText("November 2026 opened with targets proposed from the plan")).toBeVisible();
  const slab3 = page.getByRole("row", { name: "2.2 at Floor 3" });
  const steel3 = page.getByRole("row", { name: "2.3 at Floor 3" });
  await expect(slab3).toBeVisible();
  await expect(slab3.getByLabel("Target for 2.2 at Floor 3")).not.toHaveValue("");

  // The project manager lowers one target to what is realistic.
  await steel3.getByLabel("Target for 2.3 at Floor 3").fill("2");
  await page.getByRole("button", { name: "Save 1 target" }).click();
  await expect(page.getByText("1 target saved")).toBeVisible();
  await expect(steel3.getByLabel("Target for 2.3 at Floor 3")).toHaveValue("2");

  // Site progress dated inside the period counts as achieved.
  await page.getByRole("link", { name: "Progress" }).click();
  await row("Tower 1").getByRole("button", { name: "Expand" }).click();
  await row("Floor 3").hover();
  await row("Floor 3").getByRole("button", { name: "Record progress at Floor 3" }).click();
  await page.getByLabel("Date of work").fill("2026-11-20");
  await page.getByLabel("Quantity done for 2.3").fill("2.5");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Progress update saved: 1 entry")).toBeVisible();
  await page.getByRole("link", { name: "Period reviews" }).click();
  await expect(steel3).toContainText("2.5");
  // 2.5 done against a lowered target of 2: ahead of it.
  await expect(steel3).toContainText("+0.5");
  await expect(steel3).toContainText("Ahead");
  await expect(slab3).toContainText("Behind");

  // Close: figures freeze. November has ended, so the button is enabled with no hint.
  await expect(page.getByText(/You can close/)).toHaveCount(0);
  await page.getByRole("button", { name: "Close November 2026" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Close and freeze" }).click();
  await expect(page.getByText("Period closed. Its figures are frozen.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Variance review" })).toBeVisible();
  await expect(tileValue(page, "Behind target")).not.toHaveText("0");

  // Both report versions download from the closed period; the customer's has no money in it (ADR 0017).
  const internal = await reportText(page, "Internal report");
  expect(internal).toContain("Internal version");
  expect(internal).toMatch(/Margin/);
  const customer = await reportText(page, "Customer report");
  expect(customer).toContain("Customer version");
  expect(customer).toContain("Floor 3");
  expect(customer).not.toMatch(/rate|amount|cost|margin|value|budget|₹/i);

  // Variance review: reason and recovery action become a task.
  await slab3.getByRole("button", { name: "Record reason" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Reason" }).selectOption({ label: "Labour" });
  await dialog.getByLabel("Recovery action").fill("Add a second shuttering gang");
  await dialog.getByRole("combobox", { name: "Owner" }).selectOption({ label: "Vikram Shetty (Project manager)" });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Recovery action saved as a task")).toBeVisible();
  await expect(slab3).toContainText("Labour");
  await expect(slab3).toContainText("Add a second shuttering gang");
  await expect(slab3).toContainText("Vikram Shetty");
  noErrors();

  // The owner sees it on their home screen.
  await page.getByRole("link", { name: "Portfolio" }).click();
  const task = page.getByRole("listitem", { name: /Add a second shuttering gang \(2\.2 at Floor 3\)/ });
  await expect(task).toBeVisible();

  // Next review: the action is carried over and checked off.
  await page.goto(`/projects/${projectId}/periods`);
  await page.getByRole("button", { name: "Open December 2026" }).click();
  await expect(page.getByText("December 2026 opened with targets proposed from the plan")).toBeVisible();
  // An open period closes only after its last day; until then the button is there but disabled, and says when.
  const closeDecember = page.getByRole("button", { name: "Close December 2026" });
  if (new Date().toISOString().slice(0, 10) < "2026-12-31") {
    await expect(closeDecember).toBeDisabled();
    await expect(closeDecember).toHaveAccessibleDescription("You can close December 2026 after 31 Dec 2026");
    await expect(page.getByText("You can close December 2026 after 31 Dec 2026")).toBeVisible();
  } else if (new Date().toISOString().slice(0, 10) > "2027-01-01") {
    await expect(closeDecember).toBeEnabled();
    await expect(page.getByText("You can close December 2026 after")).toHaveCount(0);
  }
  const carried = page.getByRole("listitem", { name: /Add a second shuttering gang/ });
  await expect(carried).toContainText("Open");
  await carried.getByRole("button", { name: "Mark done" }).click();
  await expect(carried).toContainText("Done");
  await expect(page.getByText("1 of 1 done")).toBeVisible();
  noErrors();
});

/** Road: rows carry layer and chainage; a range update counts as achieved; a shortfall is reviewed after close. */
test("road: layer progress over a chainage range against a target, closed and reviewed", async ({ page }) => {
  test.setTimeout(150_000);
  const noErrors = watchConsole(page);
  const code = uniqueCode("RD");
  await login(page);
  await newProject(page, "Road", code, `E2E Road Period ${code}`);
  await roadStretches(page);
  await importBoq(page, "sample-road-boq.xlsx");
  await spread(page, "B1", "Package 1", "Stretch", "GSB");
  await importScheduleAndFreeze(page, "sample-road-schedule.xml", 26);

  await page.getByRole("link", { name: "Period reviews" }).click();
  await page.getByLabel("Start from the period containing").fill("2026-11-15");
  await page.getByRole("button", { name: "Open first period" }).click();
  await expect(page.getByText("November 2026 opened with targets proposed from the plan")).toBeVisible();

  // GSB over 0+000 to 3+000 on 20 November: all of the first stretch and part of the second.
  await page.getByRole("link", { name: "Progress" }).click();
  await page.getByRole("button", { name: "Record progress update" }).click();
  await page.getByLabel("Date of work").fill("2026-11-20");
  await page.getByRole("combobox", { name: /^Work/ }).selectOption({ label: "GSB: B1 Granular sub-base, grading III" });
  await page.getByLabel("From chainage").fill("0+000");
  await page.getByLabel("To chainage").fill("3+000");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Progress update saved: 2 entries")).toBeVisible();

  // Target the whole second stretch for November: only 0.5 km of it was laid.
  await page.getByRole("link", { name: "Period reviews" }).click();
  const second = page.getByRole("row").filter({ hasText: "2+500 to 5+000" });
  await expect(second).toContainText("GSB");
  const target = second.getByLabel(/^Target for B1/);
  await target.fill((await target.getAttribute("max"))!);
  await page.getByRole("button", { name: "Save 1 target" }).click();
  await expect(page.getByText("1 target saved")).toBeVisible();
  await expect(second).toContainText("Behind");

  await page.getByRole("button", { name: "Close November 2026" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Close and freeze" }).click();
  await expect(page.getByText("Period closed. Its figures are frozen.")).toBeVisible();
  await second.getByRole("button", { name: "Record reason" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Reason" }).selectOption({ label: "Hindrance" });
  await dialog.getByLabel("Recovery action").fill("Clear utility shifting at km 3");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Recovery action saved as a task")).toBeVisible();
  await expect(second).toContainText("Hindrance");
  noErrors();
});

/**
 * The first period of a project whose programme started before it (a customer's first review): structure planned in
 * October and November and not done is carried over into December and reviewed now; work done on a floor with no
 * activity shows as unplanned, against a target of 0 shown like any other value.
 */
test("building: carried-over work, unplanned work and a reason recorded while the period runs", async ({ page }) => {
  test.setTimeout(150_000);
  const noErrors = watchConsole(page);
  const code = uniqueCode("CO");
  await login(page);
  await newProject(page, "Building", code, `E2E Carry ${code}`);
  const row = (name: string) => page.getByRole("group", { name, exact: true });
  await buildingTower(page);
  await row("Tower 1").hover();
  await row("Tower 1").getByRole("button", { name: "Add inside" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Floor 0");
  await page.getByRole("dialog").getByRole("button", { name: "Add" }).click();
  await expect(row("Floor 0")).toBeVisible();
  await importBoq(page, "sample-building-boq.xlsx");
  await spread(page, "2.2", "      Tower 1", "Floor");
  // Floor N structure: Floor 1 in mid October to Floor 5 in mid December 2026. Floor 0 has no activity.
  await importScheduleAndFreeze(page, "sample-building-schedule.xlsx", 21);

  // Work on Floor 0, with nothing planned there.
  await page.getByRole("link", { name: "Progress" }).click();
  await row("Tower 1").getByRole("button", { name: "Expand" }).click();
  await row("Floor 0").hover();
  await row("Floor 0").getByRole("button", { name: "Record progress at Floor 0" }).click();
  await page.getByLabel("Date of work").fill("2026-12-05");
  await page.getByLabel("Quantity done for 2.2").fill("23");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Progress update saved: 1 entry")).toBeVisible();

  await page.getByRole("link", { name: "Period reviews" }).click();
  await page.getByLabel("Start from the period containing").fill("2026-12-13");
  await page.getByRole("button", { name: "Open first period" }).click();
  await expect(page.getByText("December 2026 opened with targets proposed from the plan")).toBeVisible();

  // Floors 1 to 3 were planned before December and are not done: carried over, targeted and behind.
  const at = (floor: string) => page.getByRole("row", { name: `2.2 at ${floor}` });
  for (const floor of ["Floor 1", "Floor 2", "Floor 3", "Floor 4", "Floor 5"]) await expect(at(floor)).toContainText("Behind");
  const target1 = at("Floor 1").getByLabel("Target for 2.2 at Floor 1");
  await expect(target1).not.toHaveValue("0");
  // Nothing planned for it in December; all of it is carried over.
  await expect(at("Floor 1").getByRole("cell").nth(1)).toHaveText("0");
  await expect(at("Floor 1").getByRole("cell").nth(2)).not.toHaveText("0");
  await expect(page.getByRole("tab", { name: "Behind (5)" })).toBeVisible();

  // Floor 0: a target of 0, shown as a value, and the work done is unplanned, ahead of it.
  const f0 = at("Floor 0");
  await expect(f0.getByLabel("Target for 2.2 at Floor 0")).toHaveValue("0");
  await expect(f0).toContainText("Unplanned");
  await expect(f0).toContainText("+23");
  await expect(f0.getByRole("button", { name: "Record reason" })).toHaveCount(0);

  // The reason is recorded right where the miss shows, while the period still runs.
  await at("Floor 1").getByRole("button", { name: "Record reason" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("carried over from before this period");
  await dialog.getByRole("combobox", { name: "Reason" }).selectOption({ label: "Labour" });
  await dialog.getByLabel("Recovery action").fill("Add a second shuttering gang");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Recovery action saved as a task")).toBeVisible();
  await expect(at("Floor 1")).toContainText("Labour");
  await expect(at("Floor 1")).toContainText("Add a second shuttering gang");
  await expect(at("Floor 1").getByRole("button", { name: "Record reason" })).toHaveCount(0);
  await expect(tileValue(page, "Behind target")).toHaveText("5");
  await expect(page.getByText("4 without a reason yet")).toBeVisible();
  noErrors();
});
