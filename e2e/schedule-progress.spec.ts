import { expect, type Page, test } from "@playwright/test";
import path from "node:path";
import { login, watchConsole } from "./helpers";

const SAMPLES = path.join(__dirname, "../docs/samples");
/** A tiny but real PNG (1x1 pixel), so the browser can show the thumbnail. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

/** The value line of a stat tile, found by its label. */
const tileValue = (page: Page, label: string) => page.locator("p", { hasText: new RegExp(`^${label}$`) }).locator("xpath=following-sibling::p[1]");

async function newProject(page: Page, kind: "Building" | "Road", code: string, name: string) {
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("button", { name: new RegExp(`^${kind}`) }).click();
  await page.getByLabel("Project name").fill(name);
  await page.getByLabel("Project code").fill(code);
  if (kind === "Road") await page.getByLabel("Length (km)").fill("10");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name: "Locations", exact: true })).toBeVisible();
}

async function importBoq(page: Page, file: string) {
  await page.getByRole("link", { name: "BOQ" }).click();
  await page.getByRole("button", { name: "Import Excel" }).first().click();
  await page.locator('input[type="file"]').setInputFiles(path.join(SAMPLES, file));
  await page.getByRole("button", { name: "Check rows" }).click();
  await page.getByRole("button", { name: /Import \d+ items/ }).click();
  await expect(page.getByText(/BOQ imported/)).toBeVisible();
}

async function spread(page: Page, code: string, under: string, type: string, layer?: string) {
  const gridRow = page.locator(".ag-row", { has: page.getByRole("gridcell", { name: code, exact: true }) }).first();
  await gridRow.locator('[col-id="assigned"] button').click();
  await page.getByLabel("Under").selectOption({ label: under });
  await page.getByLabel("Spread over every").selectOption({ label: type });
  if (layer) await page.getByLabel("Layer").selectOption({ label: layer });
  await page.getByRole("button", { name: /^Spread/ }).click();
  await expect(page.getByText("Fully assigned")).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
}

async function importScheduleAndFreeze(page: Page, file: string, count: number) {
  await page.getByRole("link", { name: "Schedule" }).click();
  await expect(page.getByText("No schedule yet")).toBeVisible();
  await page.getByRole("button", { name: "Import schedule" }).first().click();
  await page.locator('input[type="file"]').setInputFiles(path.join(SAMPLES, file));
  await expect(page.getByText("Ready to import")).toBeVisible();
  await page.getByRole("button", { name: `Import ${count} activities` }).click();
  await expect(page.getByText(new RegExp(`Schedule imported: ${count} new`))).toBeVisible();

  await page.getByRole("button", { name: "Freeze baseline" }).click();
  await expect(page.getByLabel("Name")).toHaveValue("Contract baseline");
  await page.getByRole("dialog").getByRole("button", { name: "Freeze" }).click();
  await expect(page.getByText(/Contract baseline frozen/)).toBeVisible();
  await expect(page.getByText("Contract baseline: value of linked work spread over planned dates, by month")).toBeVisible();
  await expect(page.locator("canvas").first()).toBeVisible();
}

test("building: import schedule, freeze baseline, record floor progress with a photo", async ({ page }) => {
  const noErrors = watchConsole(page);
  const code = `E2E-${Date.now().toString(36).toUpperCase()}`;
  await login(page);
  await newProject(page, "Building", code, `E2E Schedule ${code}`);

  const row = (name: string) => page.getByRole("group", { name, exact: true });
  await page.getByRole("button", { name: "Add site" }).first().click();
  await page.getByLabel("Name", { exact: true }).fill("Main site");
  await page.getByRole("dialog").getByRole("button", { name: "Add" }).click();
  for (const [parent, name, type] of [["Main site", "Block A"], ["Block A", "Tower 1", "Tower"], ["Tower 1", "Floor 1"]] as const) {
    await row(parent).hover();
    await row(parent).getByRole("button", { name: "Add inside" }).click();
    if (type) await page.getByLabel("Type").selectOption({ label: type });
    await page.getByLabel("Name", { exact: true }).fill(name);
    await page.getByRole("dialog").getByRole("button", { name: "Add" }).click();
    await expect(row(name)).toBeVisible();
  }
  await row("Floor 1").hover();
  await row("Floor 1").getByRole("button", { name: "Duplicate" }).click();
  await page.getByLabel("Number of copies").fill("4");
  await page.getByRole("button", { name: "Create copies" }).click();
  await expect(page.getByText("Floor 5", { exact: true })).toBeVisible();

  await importBoq(page, "sample-building-boq.xlsx");
  await spread(page, "2.2", "      Tower 1", "Floor");
  await spread(page, "2.3", "      Tower 1", "Floor");

  await importScheduleAndFreeze(page, "sample-building-schedule.xlsx", 21);
  await expect(page.getByRole("row", { name: "Tower 1 structure" })).toBeVisible();

  // Record progress at Floor 1: RCC by stage, steel by quantity, with a photo.
  await page.getByRole("link", { name: "Progress" }).click();
  await expect(page.getByText("Planned by today", { exact: true })).toBeVisible();
  await row("Tower 1").getByRole("button", { name: "Expand" }).click();
  await row("Floor 1").hover();
  await row("Floor 1").getByRole("button", { name: "Record progress at Floor 1" }).click();
  const rcc = page.getByRole("listitem", { name: /^2\.2 / });
  await rcc.getByLabel("Stage reached").selectOption({ label: "Started (50%)" });
  await page.getByLabel("Quantity done for 2.3").fill("12.5");
  await page.getByLabel("Add photos").setInputFiles({ name: "floor1-slab.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByText("floor1-slab.png")).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Progress update saved: 2 entries, 1 photo")).toBeVisible();

  await expect(row("Floor 1")).toContainText("%");
  await expect(row("Floor 1")).not.toContainText("0.0%");
  await expect(page.getByRole("img", { name: "floor1-slab.png" }).first()).toBeVisible();
  // Project achieved progress (and the S-curve built from the same entries) moved off zero.
  await expect(tileValue(page, "Achieved")).not.toHaveText("0.0%");

  // Project progress on the overview moves too.
  await page.getByRole("link", { name: "Overview" }).click();
  await expect(page.getByText("Physical S-curve")).toBeVisible();
  await expect(page.getByText(/Planned [\d.]+% by today/)).toBeVisible();
  await expect(tileValue(page, "Progress")).not.toHaveText("0.0%");
  noErrors();
});

test("road: import MS Project schedule, record a layer over a chainage range", async ({ page }) => {
  const noErrors = watchConsole(page);
  const code = `E2R-${Date.now().toString(36).toUpperCase()}`;
  await login(page);
  await newProject(page, "Road", code, `E2E Road Schedule ${code}`);
  const pkg = page.getByRole("group", { name: "Package 1", exact: true });
  await pkg.hover();
  await pkg.getByRole("button", { name: "Split by length" }).click();
  await page.getByLabel(/Length of each/).fill("2.5");
  await page.getByRole("button", { name: "Split", exact: true }).click();
  await expect(page.getByText("7+500 to 10+000", { exact: true }).first()).toBeVisible();

  await importBoq(page, "sample-road-boq.xlsx");
  await spread(page, "B1", "Package 1", "Stretch", "GSB");

  await importScheduleAndFreeze(page, "sample-road-schedule.xml", 26);

  await page.getByRole("link", { name: "Progress" }).click();
  await page.getByRole("button", { name: "Record progress update" }).click();
  await page.getByRole("combobox", { name: /^Work/ }).selectOption({ label: "GSB: B1 Granular sub-base, grading III" });
  await page.getByLabel("From chainage").fill("0+000");
  await page.getByLabel("To chainage").fill("3+000");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Progress update saved: 2 entries")).toBeVisible();
  await expect(page.getByText("2+500 to 3+000").first()).toBeVisible();
  await expect(tileValue(page, "Achieved")).not.toHaveText("0.0%");

  noErrors();

  // The same stretch again adds nothing and says so (the browser logs the expected 409, so the console check is above).
  await page.getByRole("button", { name: "Record progress update" }).click();
  await page.getByRole("combobox", { name: /^Work/ }).selectOption({ label: "GSB: B1 Granular sub-base, grading III" });
  await page.getByLabel("From chainage").fill("0+500");
  await page.getByLabel("To chainage").fill("1+000");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("This range is already reported as done")).toBeVisible();
});
