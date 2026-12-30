import { expect, type Page, test } from "@playwright/test";
import path from "node:path";
import { login, newProject, SAMPLES, uniqueCode, watchConsole } from "./helpers";

/**
 * Item categories and stage lists (domain model 9.2): an imported BOQ has no categories, so its items use the stages
 * Started / Completed until someone sets a category on the BOQ screen; a category with progress recorded by stage
 * changes only after the person confirms it. Company settings, Progress stages shows every list with its weights.
 */

/** The BOQ grid cell of an item's column, found by the item's id (the grid renders rows in view only). */
const cell = (page: Page, id: string, column: string) => page.locator(`.ag-row[row-id="${id}"] [col-id="${column}"]`);

async function setCategory(page: Page, id: string, category: string) {
  // Double-click starts editing; the list of categories opens from the cell's drop-down.
  await cell(page, id, "category").dblclick();
  await cell(page, id, "category").getByRole("combobox", { name: "Category" }).click();
  await page.getByRole("option", { name: category, exact: true }).click();
}

test("a BOQ item's category, set on the BOQ screen, picks the stages of its progress, and changes after confirmation once used", async ({ page }) => {
  const noErrors = watchConsole(page, [/409 \(Conflict\)/]);
  const code = uniqueCode("CAT");
  await login(page);
  await newProject(page, "Building", code, `E2E Categories ${code}`);
  const projectId = /projects\/([0-9a-f-]{36})/.exec(page.url())![1]!;
  await page.getByRole("button", { name: "Add site" }).first().click();
  await page.getByLabel("Name", { exact: true }).fill("Main site");
  await page.getByRole("dialog").getByRole("button", { name: "Add" }).click();

  // The sample BOQ has no category column: the check says what that means for progress.
  await page.getByRole("link", { name: "BOQ", exact: true }).click();
  await page.getByRole("button", { name: "Import Excel" }).first().click();
  const wizard = page.getByRole("dialog");
  await wizard.locator('input[type="file"]').setInputFiles(path.join(SAMPLES, "sample-building-boq.xlsx"));
  await wizard.getByRole("button", { name: "Check rows" }).click();
  await expect(wizard.getByRole("note", { name: "Warnings" })).toContainText(/^\d+ BOQ items have no category, so their progress uses Started \/ Completed\. Set it in a Category column \(Structure, Masonry, Finishes\) or on the BOQ screen\.$/);
  await wizard.getByRole("button", { name: /^Import \d+ rows$/ }).click();
  await expect(page.getByText(/^Imported: \d+ new/)).toBeVisible();
  await expect(wizard).toBeHidden();

  const items = (await (await page.request.get(`/api/v1/projects/${projectId}/boq`)).json()) as { id: string; code: string; quantity: string | null; category: string | null }[];
  const rcc = items.find((i) => i.code === "2.2")!;
  const other = items.find((i) => i.code === "2.3")!;
  const site = ((await (await page.request.get(`/api/v1/projects/${projectId}/locations`)).json()) as { id: string }[])[0]!;
  for (const it of [rcc, other]) expect((await page.request.post(`/api/v1/projects/${projectId}/allocations`, { data: { boqItemId: it.id, locationNodeId: site.id, quantity: Number(it.quantity) } })).ok()).toBe(true);

  // Category column: empty after the import, set to Structure in the grid.
  await page.getByPlaceholder("Search code or description").fill("2.2");
  await expect(page.getByRole("columnheader", { name: "Category" })).toBeVisible();
  await expect(cell(page, rcc.id, "category")).toHaveText("");
  await setCategory(page, rcc.id, "Structure");
  await expect(cell(page, rcc.id, "category")).toHaveText("Structure");
  await expect.poll(async () => ((await (await page.request.get(`/api/v1/projects/${projectId}/boq`)).json()) as typeof items).find((i) => i.id === rcc.id)!.category).toBe("structure");

  // Progress is typed as a quantity only: the form offers no stages.
  await page.getByRole("link", { name: "Progress", exact: true }).click();
  const siteRow = page.getByRole("group", { name: "Main site", exact: true });
  await siteRow.hover();
  await siteRow.getByRole("button", { name: "Record progress at Main site" }).click();
  await expect(page.getByLabel("Quantity done for 2.2")).toBeVisible();
  await expect(page.getByRole("dialog").getByLabel("Stage reached")).toHaveCount(0);
  // More than is left, or a correction below zero, cannot be saved, and the form says why.
  const quantity = page.getByLabel("Quantity done for 2.2");
  const save = page.getByRole("dialog").getByRole("button", { name: "Save", exact: true });
  await quantity.fill("99999999");
  await expect(page.getByText(/^Only [\d,.]+ \S+ is left to report$/)).toBeVisible();
  await expect(save).toBeDisabled();
  await page.screenshot({ path: test.info().outputPath("record-progress.png") });
  await quantity.fill("-1");
  await expect(page.getByText(/so no more than that can be taken off$/)).toBeVisible();
  await expect(save).toBeDisabled();
  await quantity.fill("1");
  await expect(save).toBeEnabled();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  // Progress by stage still comes in over the API.
  const allocations = (await (await page.request.get(`/api/v1/projects/${projectId}/allocations`)).json()) as { id: string; boqItemId: string }[];
  const entry = { allocationId: allocations.find((a) => a.boqItemId === rcc.id)!.id, stage: "shuttering" };
  const workDate = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  expect((await page.request.post(`/api/v1/projects/${projectId}/progress-entries`, { data: { mode: "allocations", workDate, entries: [entry] } })).ok()).toBe(true);

  // Now that 2.2 has progress recorded by stage, a new category asks first; keeping it changes nothing.
  await page.getByRole("link", { name: "BOQ", exact: true }).click();
  await page.getByPlaceholder("Search code or description").fill("2.2");
  await setCategory(page, rcc.id, "Masonry");
  const confirm = page.getByRole("dialog", { name: "Change the category?" });
  await expect(confirm).toContainText("2.2 has 1 progress update recorded by stage. They stay as recorded, with their quantities; later updates use the stages of the new category. Confirm to change it.");
  await expect(confirm.getByLabel("From Structure to Masonry")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("category-change-confirm.png") });
  await confirm.getByRole("button", { name: "Keep Structure" }).click();
  await expect(confirm).toBeHidden();
  await expect(cell(page, rcc.id, "category")).toHaveText("Structure");

  await setCategory(page, rcc.id, "Masonry");
  await confirm.getByRole("button", { name: "Change to Masonry" }).click();
  await expect(page.getByText("Category changed to Masonry")).toBeVisible();
  await expect(cell(page, rcc.id, "category")).toHaveText("Masonry");
  await page.getByPlaceholder("Search code or description").fill("");
  await page.screenshot({ path: test.info().outputPath("boq-categories.png") });
  noErrors();
});

test("Company settings, Progress stages lists each vertical's categories with their stages and weights", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page, "admin@navkar.demo");
  await page.getByRole("link", { name: "Company settings" }).click();
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Progress stages" }).click();
  await expect(page).toHaveURL(/\/settings\/stages$/);
  await expect(page.getByRole("link", { name: "Progress stages" })).toHaveAttribute("aria-current", "page");

  const buildings = page.getByRole("table", { name: "Building projects: stages by category" });
  const stages = (category: string) => buildings.getByRole("row", { name: category, exact: true }).getByRole("listitem");
  await expect(stages("Structure")).toHaveText(["1Shuttering20%", "2Reinforcement30%", "3Slab cast40%", "4De-shuttering10%"]);
  await expect(stages("Masonry")).toHaveText(["1Blockwork60%", "2Plaster40%"]);
  await expect(stages("Finishes")).toHaveText(["1Base coat40%", "2Finish coat60%"]);
  await expect(stages("None")).toHaveText(["1Started50%", "2Completed50%"]);
  await expect(buildings.getByRole("row", { name: "None", exact: true })).toContainText("BOQ items without a category");

  const roads = page.getByRole("table", { name: "Road projects: stages by category" });
  await expect(roads.getByRole("row")).toHaveCount(2);
  await expect(roads.getByRole("row", { name: "None", exact: true }).getByRole("listitem")).toHaveText(["1Started50%", "2Completed50%"]);
  await expect(page.getByText("No categories yet: every BOQ item uses the same stages.")).toBeVisible();

  // Readable at the laptop widths people use: nothing wraps out of its card or scrolls sideways.
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(buildings).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.screenshot({ path: test.info().outputPath(`progress-stages-${width}.png`), fullPage: true });
  }
  noErrors();
});
