import { expect, test } from "@playwright/test";
import { importBoq, login, newProject, spread, watchConsole, uniqueCode, pick } from "./helpers";

/**
 * Day 4 acceptance: Photon posts an observation that disagrees with site progress through the public API,
 * the variance shows, a person accepts it and progress changes with source "AI accepted".
 */
test("building: a Photon observation that disagrees with the site is reviewed and accepted", async ({ page }) => {
  const noErrors = watchConsole(page);
  const code = uniqueCode("BLD");
  await login(page, "admin@navkar.demo");
  await newProject(page, "Building", code, `E2E AI ${code}`);
  const projectId = /projects\/([0-9a-f-]{36})/.exec(page.url())![1]!;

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
  await importBoq(page, "sample-building-boq.xlsx");
  await spread(page, "2.2", "      Tower 1", "Floor");

  // The site reports the Floor 1 RCC as complete.
  await page.getByRole("link", { name: "Progress" }).click();
  await row("Tower 1").getByRole("button", { name: "Expand" }).click();
  await row("Floor 1").hover();
  await row("Floor 1").getByRole("button", { name: "Record progress at Floor 1" }).click();
  await page.getByRole("listitem", { name: /^2\.2 / }).getByLabel("Stage reached").selectOption({ label: "Completed (100%)" });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/Progress update saved/)).toBeVisible();

  // Photon, with an API key, sees only 40% done.
  const key = (await (await page.request.post("/api/v1/api-keys", { data: { name: `Photon ${code}` } })).json()).key as string;
  const alloc = ((await (await page.request.get(`/api/v1/projects/${projectId}/allocations`)).json()) as { id: string; locationNodeId: string }[])[0]!;
  const observation = {
    idempotencyKey: `${code}-1`,
    projectId,
    locationNodeId: alloc.locationNodeId,
    allocationId: alloc.id,
    estimatedPercent: 40,
    confidence: 0.91,
    modelName: "photon-structure",
    modelVersion: "2.3.1",
    captureDeviceId: "CAM-07",
    capturedAt: new Date(Date.now() - 60_000).toISOString(),
    evidence: [],
  };
  const post = () => page.request.post("/api/v1/observations", { headers: { authorization: `Bearer ${key}` }, data: observation });
  expect((await post()).status()).toBe(201);
  expect((await post()).status()).toBe(200); // resend ignored

  // The variance appears.
  await page.getByRole("link", { name: "AI observations" }).click();
  await expect(page.getByRole("row", { name: "Floor 1" })).toContainText("+60.0 pts");
  const item = page.getByRole("listitem", { name: "2.2 at Floor 1" });
  await expect(item).toContainText("Shown as estimate");
  await expect(item).toContainText("CAM-07");

  // Accept: progress moves to the AI's figure with source "AI accepted".
  await item.getByRole("button", { name: "Accept" }).click();
  await expect(page.getByRole("dialog")).toContainText("Progress moves from 100.0% (reported) to 40.0% (AI)");
  await page.getByRole("button", { name: "Accept and record progress" }).click();
  await expect(page.getByText(/Accepted: 2\.2 at Floor 1 is now 40\.0%/)).toBeVisible();
  await expect(page.getByRole("row", { name: "Floor 1" })).toContainText("0.0 pts");
  await page.getByRole("tab", { name: "Reviewed" }).click();
  await expect(page.getByRole("listitem", { name: "2.2 at Floor 1" })).toContainText("Accepted by Anita Rao");

  await page.getByRole("link", { name: "Progress" }).click();
  await expect(page.getByText("AI accepted").first()).toBeVisible();
  await expect(row("Tower 1")).toContainText("40.0%");

  // Item position lines up scope and work, with the AI estimate.
  await page.getByRole("link", { name: "Item position" }).click();
  await page.getByRole("button", { name: "Show allocations of 2.2" }).click();
  await expect(page.locator('.ag-row:has-text("Floor 1") [col-id="ai"]')).toContainText("40.0%");

  // The floor stack on the overview shows the floor at 40%.
  await page.getByRole("link", { name: "Overview" }).click();
  await expect(page.getByLabel("Floor 1: 40.0%")).toBeVisible();
  noErrors();
});

/** Backlog A3: "Simulate Photon" is a demo tool, offered only in demo tenants. */
test("Photon simulator: available in the demo tenant, absent elsewhere", async ({ page }) => {
  const noErrors = watchConsole(page);
  const projectByCode = async (code: string) =>
    ((await (await page.request.get("/api/v1/projects")).json()) as { id: string; code: string }[]).find((p) => p.code === code)!.id;

  await login(page, "pm@navkar.demo");
  await page.goto(`/projects/${await projectByCode("WFR-01")}/observations`);
  await page.getByRole("button", { name: "Simulate Photon" }).click();
  await expect(page.getByText(/^6 sample AI observations received$/)).toBeVisible();

  await page.context().clearCookies();
  await login(page, "owner@otherco.demo");
  const otherId = await projectByCode("OC-01");
  await page.goto(`/projects/${otherId}/observations`);
  await expect(page.getByRole("heading", { name: "AI observations" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Simulate Photon" })).toHaveCount(0);
  expect((await page.request.post(`/api/v1/projects/${otherId}/observations/sample`, { data: { count: 1 } })).status()).toBe(404);
  noErrors();
});

test("dashboards: floor stack, cash flow by month, quarter and year, and the road map", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page);
  await pick(page, "Switch project", /^Whitefield Residences/);
  await expect(page.getByLabel("Tower 1 stack")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Cash flow" })).toBeVisible();
  const table = page.getByRole("table", { name: "Cash flow table" });
  await expect(table).toContainText("Inflow");
  await page.getByRole("tab", { name: "Quarterly" }).click();
  await expect(table.getByRole("columnheader", { name: /^Q[1-4] FY \d{4}-\d{2}$/ }).first()).toBeVisible();
  await page.getByRole("tab", { name: "Yearly" }).click();
  await expect(table.getByRole("columnheader", { name: /^FY \d{4}-\d{2}$/ }).first()).toBeVisible();

  await pick(page, "Switch project", /^SH-17 Widening, km 0 to 24/);
  await expect(page.getByRole("region", { name: "Road map" }).locator("canvas")).toBeVisible();
  await page.getByRole("tab", { name: /^GSB \d+%$/ }).click();
  await expect(page.getByRole("tab", { name: /^GSB \d+%$/ })).toHaveAttribute("aria-selected", "true");
  noErrors();
});
