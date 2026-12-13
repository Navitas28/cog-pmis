import { expect, test } from "@playwright/test";
import path from "node:path";
import { importBoq, login, newProject, roadStretches, spread, watchConsole, uniqueCode, pick } from "./helpers";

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
  await expect(page.getByRole("row", { name: "Floor 1" })).toContainText("Site 60.0 pts above AI");
  const item = page.getByRole("listitem", { name: "2.2 at Floor 1" });
  await expect(item).toContainText("Shown as estimate");
  await expect(item).toContainText("CAM-07");
  // The difference says where the site stands against the AI, not a signed number.
  await expect(item).toContainText("Site 60.0 pts above AI");

  // Accept: progress moves to the AI's figure with source "AI accepted".
  await item.getByRole("button", { name: "Accept" }).click();
  await expect(page.getByRole("dialog")).toContainText("Progress moves from 100.0% (reported) to 40.0% (AI)");
  await page.getByRole("button", { name: "Accept and record progress" }).click();
  await expect(page.getByText(/Accepted: 2\.2 at Floor 1 is now 40\.0%/)).toBeVisible();
  await expect(page.getByRole("row", { name: "Floor 1" })).toContainText("Matches AI");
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

/**
 * Backlog D2 part B: Photon observes stretches of a road and gives its percent of each stretch (ADR 0006 revision 2).
 * One says a stretch the site has not reported is done, one that a stretch the site reported is not. Accepting them in
 * the review queue adds and removes coverage over those stretches, with source "AI accepted", and the map follows.
 */
test("road: accepting range observations that disagree with the site adds and removes coverage on the map", async ({ page }) => {
  const noErrors = watchConsole(page);
  const code = uniqueCode("RD");
  await login(page, "admin@navkar.demo");
  await newProject(page, "Road", code, `E2E AI Range ${code}`);
  const projectId = /projects\/([0-9a-f-]{36})/.exec(page.url())![1]!;
  await roadStretches(page);
  await importBoq(page, "sample-road-boq.xlsx");
  await spread(page, "B2", "Package 1", "Stretch", "WMM");
  await page.getByRole("link", { name: "Overview" }).click();
  await page.getByRole("button", { name: "Import alignment" }).click();
  await page.getByLabel("Alignment file").setInputFiles(path.join(__dirname, "fixtures", "road-centreline.kml"));
  await page.getByRole("dialog").getByRole("button", { name: "Save alignment" }).click();
  await expect(page.getByText(/^Alignment saved/)).toBeVisible();

  const api = async <T>(method: "get" | "post", url: string, data?: object) => {
    const r = await page.request[method](`/api/v1${url}`, data ? { data } : undefined);
    expect(r.ok(), `${method} ${url}: ${await r.text()}`).toBe(true);
    return (await r.json()) as T;
  };
  // The site reports WMM done from 2+000 to 3+000 on both sides.
  const b2 = (await api<{ id: string; code: string }[]>("get", `/projects/${projectId}/boq`)).find((i) => i.code === "B2")!;
  const today = new Date().toISOString().slice(0, 10);
  await api("post", `/projects/${projectId}/progress-entries`, { mode: "range", workDate: today, boqItemId: b2.id, layer: "wmm", side: "both", fromChainage: 2000, toChainage: 3000 });
  const allocs = await api<{ id: string; boqItemId: string; locationNodeId: string; fromChainage: string }[]>("get", `/projects/${projectId}/allocations?boqItemId=${b2.id}`);
  const at = (from: number) => allocs.find((a) => Number(a.fromChainage) === from)!;
  const key = (await api<{ key: string }>("post", "/api-keys", { name: `Photon ${code}` })).key;
  const observe = async (stretch: number, fromChainage: number, toChainage: number, estimatedPercent: number) => {
    const r = await page.request.post("/api/v1/observations", {
      headers: { authorization: `Bearer ${key}` },
      data: {
        idempotencyKey: uniqueCode("RNG"),
        projectId,
        locationNodeId: at(stretch).locationNodeId,
        allocationId: at(stretch).id,
        layer: "wmm",
        fromChainage,
        toChainage,
        estimatedPercent,
        percentOfRange: true,
        confidence: 0.93,
        modelName: "photon-road",
        modelVersion: "1.4.0",
        capturedAt: new Date(Date.now() - 60_000).toISOString(),
      },
    });
    expect(r.status(), await r.text()).toBe(201);
  };
  await observe(0, 1000, 2000, 100);
  await observe(2500, 2500, 3000, 0);

  const map = page.locator(".pmis-map").filter({ has: page.getByRole("region", { name: "Road map" }) });
  await page.reload();
  await expect(page.getByRole("tab", { name: "WMM 10%" })).toBeVisible();

  // The review queue says what accepting will do over each stretch.
  await page.getByRole("link", { name: "AI observations" }).click();
  const added = page.getByRole("listitem", { name: "B2 at 0+000 to 2+500" });
  const removed = page.getByRole("listitem", { name: "B2 at 2+500 to 5+000" });
  await expect(added).toContainText("The AI sees 1+000 to 2+000 done; figures are for that stretch. Accepting adds coverage 1+000 to 2+000.");
  await expect(added).toContainText("High confidence");
  await expect(removed).toContainText("The AI sees 2+500 to 3+000 not done; figures are for that stretch. Accepting removes coverage 2+500 to 3+000.");

  await added.getByRole("button", { name: "Accept" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Accepting adds coverage 1+000 to 2+000 (WMM): the site has 0.0% of it covered, the AI sees it done.");
  await dialog.getByRole("button", { name: "Accept and add coverage" }).click();
  await expect(page.getByText("Accepted: coverage added 1+000 to 2+000")).toBeVisible();

  await removed.getByRole("button", { name: "Accept" }).click();
  await expect(dialog).toContainText("Accepting removes coverage 2+500 to 3+000 (WMM): the site has 100.0% of it covered, the AI sees it not done.");
  await expect(dialog).toContainText("this one is a range correction whose note names this observation");
  await dialog.getByRole("button", { name: "Accept and remove coverage" }).click();
  await expect(page.getByText("Accepted: coverage removed 2+500 to 3+000")).toBeVisible();
  await expect(page.getByRole("tab", { name: "Open (0)" })).toBeVisible();

  // The history keeps every entry; the AI ones carry the source and lead back to the review queue.
  await page.getByRole("link", { name: "Progress" }).click();
  const history = page.getByRole("listitem").filter({ hasText: "B2 Wet mix macadam" });
  const removal = history.filter({ hasText: "Removed 2+500 to 3+000" });
  await expect(removal).toContainText("AI accepted");
  await expect(removal).toContainText("Range correction");
  await expect(removal).toContainText("AI observation accepted: 2+500 to 3+000 not done, seen by photon-road 1.4.0 (confidence 0.93)");
  await expect(removal).toContainText("-2,250 m3");
  await expect(history.filter({ hasText: /· 1\+000 to 2\+000/ })).toContainText("+4,500 m3");
  await expect(removal.getByRole("link", { name: "AI accepted" })).toHaveAttribute("href", `/projects/${projectId}/observations`);

  // Map: WMM is now drawn as done from 1+000 to 2+500 on both sides.
  const linear = page.waitForResponse((r) => r.url().includes("/progress/linear") && r.ok());
  await page.getByRole("link", { name: "Overview" }).click();
  const body = (await (await linear).json()) as { features: { features: { properties: { kind: string; layer: string | null; lane?: string; from: number; to: number } }[] } };
  const done = body.features.features.filter((f) => f.properties.kind === "done" && f.properties.layer === "wmm").map((f) => `${f.properties.lane} ${f.properties.from}-${f.properties.to}`);
  expect(done.sort()).toEqual(["lhs 1000-2500", "rhs 1000-2500"]);
  await expect(page.getByRole("tab", { name: "WMM 15%" })).toBeVisible();
  await expect(map).toHaveAttribute("data-ready", "true", { timeout: 20_000 });
  noErrors();
});
