import { expect, test } from "@playwright/test";
import { buildingTower, importBoq, importScheduleAndFreeze, login, newProject, pick, spread, uniqueCode, watchConsole } from "./helpers";

interface Curve {
  baseline: { name: string };
  months: { month: string; planned: string }[];
}

/** Cost loading curves and link weights (backlog C6): set them, freeze a new baseline, compare with the earlier one. */
test("project manager front-loads an activity and weights a shared link; the next baseline follows, the earlier one does not move", async ({ page }) => {
  const noErrors = watchConsole(page);
  const code = uniqueCode("CRV");
  await login(page);
  await newProject(page, "Building", code, `E2E Curves ${code}`);
  await buildingTower(page);
  await importBoq(page, "sample-building-boq.xlsx");
  await spread(page, "2.2", "      Tower 1", "Floor");
  await spread(page, "2.3", "      Tower 1", "Floor");
  await importScheduleAndFreeze(page, "sample-building-schedule.xlsx", 21);
  const projectId = new URL(page.url()).pathname.split("/")[2]!;
  const curve = async (baselineId?: string) => (await (await page.request.get(`/api/v1/projects/${projectId}/progress/curve${baselineId ? `?baselineId=${baselineId}` : ""}`)).json()) as Curve & { baseline: { id: string } };
  const contract = await curve();
  expect(contract.baseline.name).toBe("Contract baseline");

  // Front-load Floor 1 structure.
  await page.getByRole("button", { name: "Link work to Floor 1 structure" }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByLabel("Cost loading curve").selectOption({ label: "Front-loaded" });
  await expect(drawer.getByText("Most of the value early, tapering off. Applies from the next baseline frozen.")).toBeVisible();
  await drawer.getByRole("button", { name: "Save links" }).click();
  await expect(page.getByText("Floor 1 structure: 2 linked")).toBeVisible();
  await expect(page.getByRole("row", { name: "Floor 1 structure" })).toContainText("Front-loaded");

  // Floor 2 structure also plans the Floor 1 RCC, at weight 3 against 1: 75% of it moves there.
  await page.getByRole("button", { name: "Link work to Floor 2 structure" }).click();
  await drawer.getByLabel("2.2 at Floor 1").check();
  await expect(drawer.getByText("Also on 1 other activity (weight 1). Weights split its value.")).toBeVisible();
  await expect(drawer.getByText("50% planned here")).toBeVisible();
  await drawer.getByLabel("Weight of 2.2 at Floor 1").fill("3");
  await expect(drawer.getByText("75% planned here")).toBeVisible();
  await page.screenshot({ path: "test-results/cost-loading-link-drawer.png" });
  await drawer.getByRole("button", { name: "Save links" }).click();
  await expect(page.getByText("Floor 2 structure: 3 linked")).toBeVisible();

  // Nothing moves until the next freeze.
  expect((await curve()).months).toEqual(contract.months);

  await page.getByRole("button", { name: "Freeze baseline" }).click();
  await expect(page.getByLabel("Name")).toHaveValue("Revised baseline 1");
  await page.getByRole("dialog").getByRole("button", { name: "Freeze" }).click();
  await expect(page.getByText(/Revised baseline 1 frozen/)).toBeVisible();
  await expect(page.getByText(/^Revised baseline 1: value of linked work spread over planned dates/)).toBeVisible();

  const revised = await curve();
  expect(revised.baseline.name).toBe("Revised baseline 1");
  expect(revised.months).not.toEqual(contract.months);
  expect((await curve(contract.baseline.id)).months).toEqual(contract.months);

  // The S-curve card can show the earlier baseline.
  await pick(page, "Baseline shown", /^Contract baseline/);
  await expect(page.getByText(/^Contract baseline: value of linked work spread over planned dates/)).toBeVisible();
  await page.screenshot({ path: "test-results/cost-loading-schedule.png", fullPage: true });
  noErrors();
});

test("project manager sets a curve for an item category in the project settings", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page);
  // The demo project back-loads finishes. Only read here: other specs change its settings side by side.
  await pick(page, "Switch project", "Whitefield Residences");
  await page.getByRole("link", { name: "Project settings", exact: true }).click();
  const row = page.getByRole("group", { name: "Curve per category", exact: true });
  await expect(row.getByText("Set here")).toBeVisible();
  await expect(row.getByLabel("Category 1")).toHaveValue("finishes");
  await expect(row.getByLabel("Curve 1")).toHaveValue("back_loaded");

  const code = uniqueCode("CAT");
  await page.getByRole("link", { name: "Portfolio" }).click();
  await newProject(page, "Building", code, `E2E Category curves ${code}`);
  await page.getByRole("link", { name: "Project settings", exact: true }).click();
  await expect(row.getByText("Company setting", { exact: true })).toBeVisible();
  await row.getByLabel(/Use the company setting/).uncheck();
  await row.getByRole("button", { name: "Add a category curve" }).click();
  // The vertical's categories are suggested; the first one not taken is filled in.
  await expect(row.getByLabel("Category 1")).toHaveValue("structure");
  await row.getByLabel("Curve 1").selectOption({ label: "Back-loaded" });
  await row.getByRole("button", { name: "Add a category curve" }).click();
  await row.getByLabel("Category 2").fill("Structure");
  await expect(row.getByText("Each item category can have one curve")).toBeVisible();
  await row.getByLabel("Category 2").fill("masonry");
  await row.getByLabel("Curve 2").selectOption({ label: "S-shaped" });
  await page.screenshot({ path: "test-results/cost-loading-settings.png", fullPage: true });
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Project settings saved")).toBeVisible();

  // Shown by category name after a reload.
  await page.reload();
  await expect(row.getByLabel("Category 1")).toHaveValue("masonry");
  await expect(row.getByLabel("Curve 1")).toHaveValue("s_curve");
  await expect(row.getByLabel("Category 2")).toHaveValue("structure");
  await expect(row.getByLabel("Curve 2")).toHaveValue("back_loaded");
  noErrors();
});
