import { expect, test } from "@playwright/test";
import path from "node:path";
import { login, SAMPLES, watchConsole, uniqueCode } from "./helpers";

/** sample-tower-boq.xls, the messy layouts the BOQ import reads; it stays beside the customer files. */
const DOCS_SAMPLES = path.join(__dirname, "../docs/samples");

test("building: create project, build locations, import BOQ, assign quantities", async ({ page }) => {
  const noErrors = watchConsole(page);
  const code = uniqueCode("BLD");
  await login(page);

  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("button", { name: /^Building/ }).click();
  await page.getByLabel("Project name").fill(`E2E Tower ${code}`);
  await page.getByLabel("Project code").fill(code);
  await page.getByLabel("Customer").selectOption({ label: "Skyline Developers Pvt Ltd" });
  await page.getByRole("button", { name: "Create project" }).click();

  await expect(page.getByRole("heading", { name: "Locations", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add site" }).first().click();
  await page.getByLabel("Name", { exact: true }).fill("Main site");
  await page.getByRole("dialog").getByRole("button", { name: "Add" }).click();
  await expect(page.getByText("Main site")).toBeVisible();

  const row = (name: string) => page.getByRole("group", { name, exact: true });
  const addInside = async (rowText: string, name: string, type?: string) => {
    await row(rowText).hover();
    await row(rowText).getByRole("button", { name: "Add inside" }).click();
    if (type) await page.getByLabel("Type").selectOption({ label: type });
    await page.getByLabel("Name", { exact: true }).fill(name);
    await page.getByRole("dialog").getByRole("button", { name: "Add" }).click();
    await expect(page.getByText(name, { exact: true })).toBeVisible();
  };
  await addInside("Main site", "Block A");
  await addInside("Block A", "Tower 1", "Tower");
  await addInside("Tower 1", "Floor 1");

  await row("Floor 1").hover();
  await row("Floor 1").getByRole("button", { name: "Duplicate" }).click();
  await page.getByLabel("Number of copies").fill("4");
  await page.getByRole("button", { name: "Create copies" }).click();
  await expect(page.getByText("Floor 5", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "BOQ", exact: true }).click();
  await expect(page.getByText("No BOQ yet")).toBeVisible();
  await page.getByRole("button", { name: "Import Excel" }).first().click();
  await page.locator('input[type="file"]').setInputFiles(path.join(SAMPLES, "sample-building-boq.xlsx"));
  await expect(page.getByLabel("Header row")).toHaveValue("3");
  await page.getByRole("button", { name: "Check rows" }).click();
  await expect(page.getByText("No errors", { exact: true })).toBeVisible();
  // The subtotal row is left out, and says so.
  await page.getByRole("tab", { name: /^No change/ }).click();
  await expect(page.getByRole("row", { name: "Row 12" })).toContainText("Total or tax row");
  await page.getByRole("button", { name: "Import 17 rows" }).click();
  await expect(page.getByText(/^Imported: 17 new, 0 updated, 1 unchanged\./)).toBeVisible();

  // Sub-item tree from letter codes, with parent roll-up.
  await expect(page.getByRole("gridcell", { name: "1.1.a", exact: true })).toBeVisible();
  await expect(page.getByRole("gridcell", { name: "Ordinary soil", exact: true })).toBeVisible();

  // Assign RCC (2.2) across the floors.
  const gridRow = page.locator(".ag-row", { has: page.getByRole("gridcell", { name: "2.2", exact: true }) }).first();
  await gridRow.locator('[col-id="assigned"] button').click();
  await expect(page.getByText("Nothing assigned yet.")).toBeVisible();
  await page.getByLabel("Under").selectOption({ label: "      Tower 1" });
  await page.getByLabel("Spread over every").selectOption({ label: "Floor" });
  await page.getByRole("button", { name: /^Spread/ }).click();
  await expect(page.getByText("Spread over 5 floors")).toBeVisible();
  await expect(page.getByText("Fully assigned")).toBeVisible();
  noErrors();
});

test("road: split package into stretches", async ({ page }) => {
  const noErrors = watchConsole(page);
  const code = uniqueCode("RD");
  await login(page);
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("button", { name: /^Road/ }).click();
  await page.getByLabel("Project name").fill(`E2E Road ${code}`);
  await page.getByLabel("Project code").fill(code);
  await page.getByLabel("Length (km)").fill("10");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name: "Locations", exact: true })).toBeVisible();
  await expect(page.getByText("0+000 to 10+000").first()).toBeVisible();
  const pkg = page.getByRole("group", { name: "Package 1", exact: true });
  await pkg.hover();
  await pkg.getByRole("button", { name: "Split by length" }).click();
  await page.getByLabel(/Length of each/).fill("2.5");
  await page.getByRole("button", { name: "Split", exact: true }).click();
  await expect(page.getByText("7+500 to 10+000", { exact: true }).first()).toBeVisible();

  // A second split would lay another set of stretches over the first: the dialog says so and offers no split.
  await pkg.hover();
  await pkg.getByRole("button", { name: "Split by length" }).click();
  const split = page.getByRole("dialog");
  await expect(split.getByText("Package 1 already has stretches over its chainage. Delete them first to split it again.")).toBeVisible();
  await expect(split.getByLabel(/Length of each/)).toHaveCount(0);
  await expect(split.getByRole("button", { name: "Split", exact: true })).toBeDisabled();
  await split.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("group", { name: /^\d+\+\d{3} to \d+\+\d{3}$/ })).toHaveCount(4);

  // A package takes a chainage range, as the first one got from "Length (km)", and can then be split.
  await page.getByRole("button", { name: "Add package" }).click();
  const add = page.getByRole("dialog");
  await expect(add.getByLabel("At chainage")).toHaveCount(0);
  await add.getByLabel("Name", { exact: true }).fill("Package 2");
  await add.getByLabel("From chainage").fill("10+000");
  await add.getByLabel("To chainage").fill("15+000");
  await add.getByRole("button", { name: "Add", exact: true }).click();
  const pkg2 = page.getByRole("group", { name: "Package 2", exact: true });
  await expect(pkg2.getByText("10+000 to 15+000", { exact: true })).toBeVisible();
  await pkg2.hover();
  await expect(pkg2.getByRole("button", { name: "Split by length" })).toBeVisible();
  // A copy would lie over the same chainage.
  await expect(pkg2.getByRole("button", { name: "Duplicate" })).toHaveCount(0);

  // A structure inside a package sits at one chainage.
  await pkg2.getByRole("button", { name: "Add inside" }).click();
  await page.getByLabel("Type").selectOption({ label: "Structure" });
  await page.getByLabel("Name", { exact: true }).fill("Box culvert");
  await page.getByLabel("At chainage").fill("12+200");
  await page.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("group", { name: "Box culvert", exact: true }).getByText("at 12+200", { exact: true })).toBeVisible();
  noErrors();
});

test("building: tower-wise .xls BOQ places quantities at towers automatically", async ({ page }) => {
  const noErrors = watchConsole(page);
  const code = uniqueCode("TWR");
  await login(page);
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("button", { name: /^Building/ }).click();
  await page.getByLabel("Project name").fill(`E2E Towers ${code}`);
  await page.getByLabel("Project code").fill(code);
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name: "Locations", exact: true })).toBeVisible();

  const row = (name: string) => page.getByRole("group", { name, exact: true });
  await page.getByRole("button", { name: "Add site" }).first().click();
  await page.getByLabel("Name", { exact: true }).fill("Site");
  await page.getByRole("dialog").getByRole("button", { name: "Add" }).click();
  await row("Site").hover();
  await row("Site").getByRole("button", { name: "Add inside" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Block 1");
  await page.getByRole("dialog").getByRole("button", { name: "Add" }).click();
  for (const t of ["Podium", "Tower A", "Tower B"]) {
    await row("Block 1").hover();
    await row("Block 1").getByRole("button", { name: "Add inside" }).click();
    await page.getByLabel("Type").selectOption({ label: "Tower" });
    await page.getByLabel("Name", { exact: true }).fill(t);
    await page.getByRole("dialog").getByRole("button", { name: "Add" }).click();
    await expect(row(t)).toBeVisible();
  }

  await page.getByRole("link", { name: "BOQ", exact: true }).click();
  await page.getByRole("button", { name: "Import Excel" }).first().click();
  await page.locator('input[type="file"]').setInputFiles(path.join(DOCS_SAMPLES, "sample-tower-boq.xls"));
  await expect(page.getByLabel("Sheet")).toHaveValue("BOQ");
  // Quantity columns per tower are matched to the locations by name.
  const perLocation = page.getByRole("region", { name: "Quantity per location" });
  await expect(perLocation.getByRole("combobox", { name: "Tower B" })).toHaveValue("7");
  await expect(perLocation.getByRole("combobox", { name: "Podium" })).toHaveValue("5");
  await page.screenshot({ path: test.info().outputPath("tower-boq-map.png"), fullPage: true });
  await page.getByRole("button", { name: "Check rows" }).click();
  await expect(page.getByText("No errors", { exact: true })).toBeVisible();
  await expect(page.getByRole("row", { name: "Row 7" })).toContainText("8300");
  await page.getByRole("tab", { name: /^No change/ }).click();
  await expect(page.getByText("Priced row without a code (check in Excel)")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("tower-boq-check.png"), fullPage: true });
  await page.getByRole("button", { name: /^Import \d+ rows$/ }).click();
  await expect(page.getByText(/^Imported: \d+ new, 0 updated/)).toBeVisible();
  await expect(page.getByRole("gridcell", { name: "EXV-1.a", exact: true })).toBeVisible();
  // 22 quantities placed at the towers: the BOQ shows the items fully assigned.
  await expect(page.locator(".ag-row", { has: page.getByRole("gridcell", { name: "EXV-1.a", exact: true }) }).first()).toContainText("10,300");
  noErrors();
});
