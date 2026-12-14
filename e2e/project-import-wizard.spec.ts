import { expect, test } from "@playwright/test";
import path from "node:path";
import { login, oneAtATime, tileValue, uniqueCode, watchConsole } from "./helpers";

/**
 * A new project from a schedule file (ADR 0026, domain model 20.5), the way a project manager does it: upload an MS
 * Project XML with the project's details, check the outline roles and change one, check the preview and its issues,
 * create the project and land on its home with the setup list, see the steps nested in its import log, see the revert
 * refused while a draft BOQ item it created holds a rate set since, then revert it.
 * MS Project XML is read without the schedule converter, so this needs no Java.
 */
const SCHEDULE = path.join(__dirname, "fixtures/tower-block-schedule.xml");

test("creates a project from a schedule file, then reverts it", async ({ page }) => {
  // The revert refused while a BOQ item the import created holds a rate set since.
  const consoleClean = watchConsole(page, [/status of 409 \(Conflict\)/]);
  const code = uniqueCode("TB");
  await login(page);

  // Upload, with the project's details.
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("button", { name: /^Building/ }).click();
  await page.getByRole("tab", { name: "Create from a schedule file" }).click();
  await page.getByRole("button", { name: "Upload and check" }).click();
  await expect(page.getByText("Choose the schedule file")).toBeVisible();
  await page.getByLabel("Project name").fill("Tower block from MS Project");
  await page.getByLabel("Project code").fill(code);
  await page.getByLabel("Schedule file").setInputFiles(SCHEDULE);
  // The file picked, in the form (the list of earlier project imports below may name the same file).
  await expect(page.locator("form").getByText("tower-block-schedule.xml", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Upload and check" }).click();

  // Outline roles, as suggested from the file: trade, item, then floors as locations.
  await expect(page.getByRole("heading", { name: "Outline levels" })).toBeVisible();
  await expect(page.getByLabel("Level 2 stands for")).toHaveValue("boq_item");
  await expect(page.getByLabel("Level 3 stands for")).toHaveValue("location");
  const tree = page.getByRole("tree", { name: "Outline" });
  await expect(tree.getByRole("treeitem", { name: "2 FINISHES" })).toBeVisible();

  // One branch differs: the finishes trade is only work on the schedule, with no BOQ items of its own. The branch
  // changes; the concrete branch keeps the suggested roles, and the counts follow.
  await page.getByRole("button", { name: "Change role: FINISHES" }).click();
  await page.getByLabel("This line").selectOption("activity_only");
  await page.getByLabel("Level 2 lines in this branch").selectOption("activity_only");
  const finishes = tree.getByRole("treeitem", { name: "2 FINISHES" });
  await expect(finishes.getByText("set for this branch")).toHaveCount(2);
  await expect(tree.getByRole("treeitem", { name: "1 CONCRETE" }).getByText("suggested").first()).toBeVisible();
  await expect(tileValue(page, "Draft BOQ items")).toHaveText("3");

  // The preview: locations, draft BOQ items, the typo flagged, and the baseline from the planned dates.
  await page.getByRole("button", { name: "Preview" }).last().click();
  const locations = page.getByRole("tree", { name: "Locations" });
  for (const floor of ["Ground floor", "First floor", "Second floor", "Tird floor"]) await expect(locations.getByRole("treeitem", { name: floor })).toBeVisible();
  const typos = page.getByRole("region", { name: "Possible typos" });
  await expect(typos).toContainText('"Tird floor" may be a misspelling of "Third floor"');
  await expect(tileValue(page, "Issues to check")).toHaveText("1 warning");
  await expect(page.getByText("Each says what the import does with the lines. Your file is never changed")).toBeVisible();
  const items = page.getByRole("table", { name: "Draft BOQ items" });
  await expect(items.getByRole("row")).toHaveCount(4);
  await expect(items).toContainText("Columns");
  await expect(items).not.toContainText("Plaster");
  await expect(page.getByText("From the planned dates (the file has no baseline)")).toBeVisible();

  // Create: the commit runs in the background, then the project's home lists what to fill in.
  // Creating may add the file's calendar to the company's list, which other specs change too: one at a time.
  await oneAtATime("tenant-settings", async () => {
    await page.getByRole("button", { name: "Create project" }).click();
    await expect(page.getByRole("heading", { name: "Tower block from MS Project" })).toBeVisible({ timeout: 30_000 });
  });
  await expect(page.getByText(/Project created from tower-block-schedule\.xml/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Project setup" })).toBeVisible();
  await expect(page.getByText(/BOQ items have no rate/)).toBeVisible();

  // Baseline 1 holds the file's dates only, with no work linked yet: the planned S-curve says so instead of loading.
  const projectUrl = page.url();
  await page.goto(`${projectUrl}/schedule`);
  await expect(page.getByText("Baseline 1 plans dates only", { exact: true })).toBeVisible();

  // The import log shows the three steps under the project import, with no revert of a step on its own.
  await page.goto(`${projectUrl}/imports`);
  const log = page.getByRole("table", { name: "Imports" });
  await expect(log.getByRole("row", { name: "Project import" })).toContainText("in 3 steps");
  await expect(log.getByRole("row", { name: "tower-block-schedule.xml - Locations" })).toBeVisible();
  await expect(log.getByRole("row", { name: "tower-block-schedule.xml - Activities" })).toBeVisible();
  await expect(log.getByRole("button", { name: "Revert" })).toHaveCount(0);

  // A rate set in the BOQ grid on a draft item the import created: reverting would lose it, so it is refused, with
  // the reason in the dialog, and nothing changes.
  const projectId = new URL(projectUrl).pathname.split("/")[2]!;
  const boqRows = async () => (await (await page.request.get(`/api/v1/projects/${projectId}/boq`)).json()) as { id: string; code: string; isLeaf: boolean; rate: string | null }[];
  const leaf = (await boqRows()).find((r) => r.isLeaf)!;
  await page.goto(`${projectUrl}/boq`);
  await page.locator(`.ag-row[row-id="${leaf.id}"] [col-id="rate"]`).dblclick();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("5000");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await boqRows()).find((r) => r.id === leaf.id)!.rate).toBe("5000.00");
  await page.goto(`${projectUrl}/imports`);
  await log.getByRole("link", { name: /Revert it as a whole/ }).click();
  const list = page.getByRole("table", { name: "Project imports" });
  const row = list.getByRole("row", { name: new RegExp(`^${code} `) });
  await row.getByRole("button", { name: "Revert" }).click();
  await page.getByRole("button", { name: "Revert import" }).click();
  const dialog = page.getByRole("dialog", { name: "Revert this import?" });
  await expect(dialog.getByRole("alert")).toHaveText(`This import cannot be reverted: ${leaf.code} was changed after it.`);
  await expect(dialog.getByRole("button", { name: "Revert import" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close" }).last().click();
  await expect(row).toContainText("Created");
  expect((await boqRows()).find((r) => r.id === leaf.id)!.rate).toBe("5000.00");

  // With the rate cleared again, the whole import reverts from the New project page: the project is archived.
  expect((await page.request.patch(`/api/v1/projects/${projectId}/boq/items/${leaf.id}`, { data: { rate: null } })).status()).toBe(200);
  await expect(row).toContainText("Created");
  await row.getByRole("button", { name: "Revert" }).click();
  await page.getByRole("button", { name: "Revert import" }).click();
  await expect(page.getByText(`The project ${code} is archived.`)).toBeVisible();
  await expect(row).toContainText("Reverted");

  // The archived project leaves the portfolio and the project picker; a direct link says it is archived.
  await page.getByRole("link", { name: "Portfolio" }).click();
  await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByText(code)).toHaveCount(0);
  await page.getByRole("combobox", { name: "Switch project" }).click();
  await expect(page.getByRole("option").first()).toBeVisible();
  await expect(page.getByRole("option", { name: /Tower block from MS Project/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.goto(`${projectUrl}/schedule`);
  await expect(page.getByText("This project is archived")).toBeVisible();
  await expect(page.getByText(`the code ${code} stays reserved`)).toBeVisible();
  consoleClean();
});

test("two quick role picks both stay, when the first one reaches the server last", async ({ page }) => {
  const consoleClean = watchConsole(page);
  await login(page);
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("button", { name: /^Building/ }).click();
  await page.getByRole("tab", { name: "Create from a schedule file" }).click();
  await page.getByLabel("Project name").fill("Tower block, quick picks");
  await page.getByLabel("Project code").fill(uniqueCode("TQ"));
  await page.getByLabel("Schedule file").setInputFiles(SCHEDULE);
  await page.getByRole("button", { name: "Upload and check" }).click();
  await expect(page.getByRole("heading", { name: "Outline levels" })).toBeVisible();

  // A busy server or network: the first role change reaches the API after the second.
  let first = true;
  await page.route("**/api/v1/project-imports/*/roles", async (route) => {
    if (first) {
      first = false;
      await new Promise((r) => setTimeout(r, 1_500));
    }
    await route.continue();
  });
  await page.getByRole("button", { name: "Change role: FINISHES" }).click();
  await page.getByLabel("This line").selectOption("activity_only");
  await page.getByLabel("Level 2 lines in this branch").selectOption("activity_only");
  const finishes = page.getByRole("tree", { name: "Outline" }).getByRole("treeitem", { name: "2 FINISHES" });
  await expect(finishes.getByText("set for this branch")).toHaveCount(2);
  await expect(tileValue(page, "Draft BOQ items")).toHaveText("3");
  // What was saved, as the next visit shows it.
  await page.waitForTimeout(2_000);
  await page.reload();
  await expect(finishes.getByText("set for this branch")).toHaveCount(2);
  await expect(tileValue(page, "Draft BOQ items")).toHaveText("3");
  consoleClean();
});
