import { expect, type Locator, type Page, test } from "@playwright/test";
import { resolveLabel, type SpaceTimeline } from "@pmis/shared";
import path from "node:path";
import { buildingModel, buildingNodeSummary, buildingTimeline, roadModel, roadNodeSummary, roadTimeline } from "../apps/web/src/features/space/fixtures";
import { formatDate } from "../apps/web/src/lib/format";
import { buildingTower, importBoq, login, newProject, pick, signInByPhone, spread, uniqueCode, SAMPLES, watchConsole } from "./helpers";
import { canvasAtRest, lastMonthFrame, projectId, seededGap, serveTerrainFixtures, spaceCanvas, spaceTimeline, waitForSpace } from "./space-helpers";

/**
 * Time for a long scene test, in seconds as measured on an ordinary CI runner. The scene is drawn in software, so a
 * slower runner takes up to half as long again: a test that needed 2.2 minutes on one run needed 3.2 on another.
 */
const SLOW = (seconds: number) => Math.round(seconds * 1.7) * 1000;

/**
 * The 3D project space (ADR 0027, plan 3d-space-phase-a): flows on the seeded projects and on new ones, then
 * screenshots at fixed camera presets. The space projects in playwright.config.ts run Chrome with software WebGL
 * (SwiftShader), so frames are the same pixels on any machine; terrain tiles come from e2e/fixtures/terrain.
 *
 * Seeded (apps/api/src/db/seed): WFR-01 Whitefield Residences has 2 towers of Floor 1-12; SH17-W (SH-17 Widening) has
 * a cross-section and one range correction last month (a stretch of a layer taken out, relaid today).
 * The seeded projects are only read here; the flow that records progress builds its own project, so other specs that
 * read the seeded figures are not disturbed.
 */

const BUILDING = "WFR-01";
const ROAD = "SH17-W";

const panel = (page: Page) => page.getByRole("complementary", { name: "Selected location" });
const panelHeading = (page: Page) => panel(page).getByRole("heading", { level: 2 });
/** A figure tile of the panel (Reported, Planned, Variance, AI estimate): its value line. */
const panelFigure = (page: Page, label: string) =>
  panel(page).getByRole("region", { name: "Figures" }).getByRole("term").filter({ hasText: new RegExp(`^\\s*${label}\\s*$`) }).locator("xpath=following-sibling::dd[1]");
const slider = (page: Page) => page.getByRole("slider", { name: "Timeline date" });
/** A figure of the time slider's summary (Achieved, Planned, Gap). */
const summaryFigure = (page: Page, term: string) => page.locator("dt", { hasText: new RegExp(`^\\s*${term}\\s*$`) }).locator("xpath=following-sibling::dd[1]");
const modeRadio = (page: Page, name: string) => page.getByRole("radiogroup", { name: "Colour by" }).getByRole("radio", { name, exact: true });
const viewRadio = (page: Page, name: string) => page.getByRole("radiogroup", { name: "Camera view" }).getByRole("radio", { name, exact: true });
const search = (page: Page) => new URL(page.url()).searchParams;

/** Moves the time slider by whole frames with the keyboard, as a person stepping month by month would. */
async function stepFrames(page: Page, by: number) {
  await slider(page).focus();
  for (let i = 0; i < Math.abs(by); i++) await page.keyboard.press(by < 0 ? "ArrowLeft" : "ArrowRight");
}

/** Steps the time slider to a frame date of the timeline. */
async function scrubTo(page: Page, timeline: SpaceTimeline, date: string) {
  const now = Number(await slider(page).getAttribute("aria-valuenow"));
  const to = timeline.frames.findIndex((f) => f.date === date);
  expect(to, `frame ${date}`).toBeGreaterThanOrEqual(0);
  await stepFrames(page, to - now);
  await expect(slider(page)).toHaveAttribute("aria-valuenow", String(to));
}

/**
 * Clicks a level in the canvas where its label points: each side label has a leader line whose dot sits on the
 * level's corner, so a point a little inside from the dot is on the level itself. Waits for the camera to settle (the
 * label stops moving) first. Returns the level the panel opens on.
 */
async function clickLevelInCanvas(page: Page, labelText: RegExp): Promise<string> {
  const canvas = spaceCanvas(page);
  const labels = canvas.locator('[data-shown="1"]').filter({ has: page.getByText(labelText) });
  await expect(labels.first()).toBeVisible();
  const count = await labels.count();
  for (let i = 0; i < count; i++) {
    // The leader line's dot: the first span of the leader, the label's first child.
    const dot = labels.nth(i).locator("xpath=./span[1]/span[1]");
    if (!(await dot.count())) continue;
    let box = await dot.boundingBox();
    await expect(async () => {
      const now = await dot.boundingBox();
      const still = !!box && !!now && Math.abs(now.x - box.x) < 1 && Math.abs(now.y - box.y) < 1;
      box = now;
      expect(still, "the camera is still moving").toBe(true);
    }).toPass({ intervals: [250] });
    await page.mouse.click(box!.x - 10, box!.y + box!.height / 2);
    const heading = panelHeading(page);
    await heading.waitFor({ timeout: 2_000 }).catch(() => undefined);
    if (await heading.isVisible()) {
      const name = (await heading.textContent())!.trim();
      if (labelText.test(name)) return name;
    }
  }
  throw new Error(`No level matching ${labelText} could be clicked in the canvas`);
}

test.describe("building", () => {
  // Each step redraws in software WebGL; on a busy machine a click can take seconds, so these flows get more time.
  test("from the overview to a floor: the figures match the overview's, and the panel's sections", async ({ page }) => {
    test.setTimeout(SLOW(150));
    const noErrors = watchConsole(page);
    await login(page);
    await pick(page, "Switch project", /^Whitefield Residences/);

    // The overview's floors widget opens the 3D space.
    await page.getByRole("link", { name: "Open in 3D" }).click();
    await expect(page).toHaveURL(/\/space$/);
    await waitForSpace(page);
    await expect(panel(page)).toHaveCount(0);
    await page.goBack();

    // Its tower link opens the space on that tower, with the panel.
    await page.getByTitle("Open Tower 1 in 3D").click();
    await expect(page).toHaveURL(/\/space\?node=/);
    await waitForSpace(page);
    await expect(panelHeading(page)).toHaveText("Tower 1");
    await page.getByRole("button", { name: "Close panel" }).click();
    await expect(panel(page)).toHaveCount(0);

    // A floor clicked in the canvas: the panel names it and gives the overview widget's figure for it.
    const floor = await clickLevelInCanvas(page, /^Floor \d+$/);
    // The path over the canvas names the floor and the tower it is in.
    const path = page.getByRole("navigation", { name: "Location path" });
    await expect(path.locator('[aria-current="page"]')).toHaveText(floor);
    const tower = (await path.getByTitle(/^Tower: /).textContent())!.trim();
    const reported = (await panelFigure(page, "Reported").textContent())!.trim();
    expect(search(page).get("node")).toBeTruthy();
    await page.getByRole("link", { name: "Overview", exact: true }).click();
    const overview = await page.getByLabel(`${tower} stack`).getByLabel(new RegExp(`^${floor}: `)).getAttribute("aria-label");
    expect(overview).toBe(`${floor}: ${reported === "-" ? "no work" : reported}`);
    await page.goBack();
    await waitForSpace(page);
    await expect(panelHeading(page)).toHaveText(floor);

    // The panel's sections.
    const tabs = panel(page).getByRole("tablist", { name: "Sections" });
    for (const name of [/^BOQ/, /^Schedule/, /^Photon/, /^Tasks/, /^Progress/]) {
      await tabs.getByRole("tab", { name }).click();
      await expect(tabs.getByRole("tab", { name })).toHaveAttribute("aria-selected", "true");
      await expect(panel(page).getByRole("tabpanel")).toBeVisible();
    }
    await tabs.getByRole("tab", { name: /^BOQ/ }).click();
    await expect(panel(page).getByRole("tabpanel")).not.toContainText("Not available for your role");
    noErrors();
  });

  test("colour modes, the time slider and the table", async ({ page }) => {
    test.setTimeout(SLOW(150));
    const noErrors = watchConsole(page);
    await login(page);
    const id = await projectId(page, BUILDING);
    const timeline = await spaceTimeline(page, id);
    await page.goto(`/projects/${id}/space`);
    await waitForSpace(page);

    // Colour modes: each one checked, kept in the URL, with its own legend.
    for (const [name, key] of [["Variance", "variance"], ["Schedule", "schedule"], ["AI vs reported", "ai"], ["Progress", null]] as const) {
      await modeRadio(page, name).click();
      await expect(modeRadio(page, name)).toHaveAttribute("aria-checked", "true");
      expect(search(page).get("mode")).toBe(key);
      await expect(page.getByRole("list", { name: `${name} legend` })).toBeVisible();
    }

    // The time slider: a past month moves the summary, and back to today.
    const achievedToday = (await summaryFigure(page, "Achieved").textContent())!.trim();
    const past = lastMonthFrame(timeline).date;
    await scrubTo(page, timeline, past);
    await expect(page).toHaveURL(new RegExp(`[?&]at=${past}`));
    await expect(summaryFigure(page, "Achieved")).not.toHaveText(achievedToday);
    await scrubTo(page, timeline, timeline.today);
    await expect(page).not.toHaveURL(/[?&]at=/);
    await expect(summaryFigure(page, "Achieved")).toHaveText(achievedToday);

    // The table of every node: a row selects its node.
    await page.getByRole("button", { name: "Table", exact: true }).click();
    const table = page.getByTestId("space-table");
    await expect(table.getByRole("table")).toBeVisible();
    const row = table.getByRole("row").filter({ has: page.getByText("Floor 3", { exact: true }) }).first();
    await row.click();
    await expect(row).toHaveAttribute("aria-current", "true");
    await expect(panelHeading(page)).toHaveText("Floor 3");
    // Sorted, the two towers' floors of the same name read apart by their tower.
    await table.getByRole("button", { name: "Name", exact: true }).click();
    const namesakes = table.getByRole("row").filter({ has: page.getByText("Floor 3", { exact: true }) });
    await expect(namesakes).toHaveCount(2);
    await expect(namesakes.nth(0)).toContainText("Tower 1");
    await expect(namesakes.nth(1)).toContainText("Tower 2");
    noErrors();
  });

  test("the URL keeps the node, mode, view and time across a reload, and back steps out", async ({ page }) => {
    test.setTimeout(SLOW(120));
    const noErrors = watchConsole(page);
    await login(page);
    const id = await projectId(page, BUILDING);
    const timeline = await spaceTimeline(page, id);
    await page.goto(`/projects/${id}`);
    await page.getByTitle("Open Tower 2 in 3D").click();
    await waitForSpace(page);
    await expect(panelHeading(page)).toHaveText("Tower 2");
    const node = search(page).get("node");

    await viewRadio(page, "Top Plan").click();
    await modeRadio(page, "Variance").click();
    const past = lastMonthFrame(timeline).date;
    await scrubTo(page, timeline, past);
    await expect(page).toHaveURL(new RegExp(`at=${past}`));

    await page.reload();
    await waitForSpace(page);
    const kept = search(page);
    expect([kept.get("node"), kept.get("mode"), kept.get("view"), kept.get("at")]).toEqual([node, "variance", "top", past]);
    await expect(panelHeading(page)).toHaveText("Tower 2");
    await expect(modeRadio(page, "Variance")).toHaveAttribute("aria-checked", "true");
    await expect(viewRadio(page, "Top Plan")).toHaveAttribute("aria-checked", "true");
    await expect(slider(page)).toHaveAttribute("aria-valuenow", String(timeline.frames.findIndex((f) => f.date === past)));

    // Back undoes the choices one by one (the slider replaces its entry), then leaves for the overview.
    await page.goBack();
    await expect(modeRadio(page, "Progress")).toHaveAttribute("aria-checked", "true");
    expect(search(page).has("at")).toBe(false);
    await expect(slider(page)).toHaveAttribute("aria-valuenow", String(timeline.frames.findIndex((f) => f.date === timeline.today)));
    await page.goBack();
    await expect(viewRadio(page, "3D Iso")).toHaveAttribute("aria-checked", "true");
    await page.goBack();
    await expect(page).not.toHaveURL(/\/space/);
    await expect(page.getByLabel("Tower 2 stack")).toBeVisible();
    noErrors();
  });

  test("edit model: a tower's footprint step shows the other towers, named in the map's legend", async ({ page }) => {
    test.setTimeout(SLOW(120));
    const noErrors = watchConsole(page);
    await login(page);
    await pick(page, "Switch project", /^Whitefield Residences/);
    await page.getByTitle("Open Tower 2 in 3D").click();
    await waitForSpace(page);
    await expect(panelHeading(page)).toHaveText("Tower 2");
    // Every tower has its outline, so nothing is offered as missing.
    await expect(page.getByTestId("space-add-columns")).toHaveCount(0);
    await page.getByTestId("space-edit-model").click();
    const setup = page.getByTestId("building-setup");
    await expect(setup.getByRole("complementary", { name: "Footprint" })).toContainText("Closed outline");
    await expect(setup.locator(".pmis-map")).toHaveAttribute("data-ready", "true", { timeout: 20_000 });
    // Tower 1 is drawn for context, so Tower 2 is traced beside it; the legend says what the grey outline is.
    await expect(setup.locator(".pmis-map")).toContainText("Other towers");
    await setup.getByRole("button", { name: "Close setup" }).click();
    await waitForSpace(page);
    noErrors();
  });

  test("a new building: the setup wizard draws the footprint, builds the model, and progress recorded from the panel colours the floor", async ({ page }) => {
    test.setTimeout(SLOW(180));
    const noErrors = watchConsole(page);
    const code = uniqueCode("B3D");
    await login(page);
    await newProject(page, "Building", code, `E2E 3D Building ${code}`);
    await buildingTower(page);
    await importBoq(page, "sample-building-boq.xlsx");
    await spread(page, "2.2", "      Tower 1", "Floor");
    const id = page.url().match(/\/projects\/([^/]+)/)![1]!;
    // A site boundary (about 120 m square), so the footprint map opens at building scale over it.
    const [lon, lat, d] = [77.5946, 12.9716, 0.00055];
    const ring = [[lon - d, lat - d], [lon + d, lat - d], [lon + d, lat + d], [lon - d, lat + d], [lon - d, lat - d]];
    const r = await page.request.put(`/api/v1/projects/${id}/spatial/site`, { data: { geometry: { type: "Polygon", coordinates: [ring] } } });
    expect(r.ok(), await r.text()).toBe(true);

    await page.goto(`/projects/${id}/space`);
    const setup = page.getByTestId("building-setup");
    await expect(setup.getByRole("heading", { name: "Build your model in 1 minute" })).toBeVisible();
    const map = setup.locator(".pmis-map");
    await expect(map).toHaveAttribute("data-ready", "true", { timeout: 20_000 });
    const box = (await map.boundingBox())!;
    for (const [x, y] of [
      [0.4, 0.35],
      [0.6, 0.35],
      [0.6, 0.6],
      [0.4, 0.6],
    ] as const) {
      await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
    }
    await page.keyboard.press("Enter");
    await expect(setup.getByRole("complementary", { name: "Footprint" })).toContainText("Closed outline");
    await setup.getByRole("button", { name: "Continue" }).click();
    await expect(setup.getByLabel("Typical floor height")).toBeVisible();
    await setup.getByLabel("Typical floor height").fill("3.2");
    await expect(page.getByTestId("space-preview")).toBeVisible();
    // The "is in the model" message goes after 4 s, and drawing the first scene in software can hold the page for longer
    // than that, so what lasts is checked instead: the save, the wizard closed (it stays while there is nothing to
    // draw), then the scene. The wizard goes first, as its preview is a ready scene too; it gets the scene's time.
    const saved = page.waitForResponse((r) => r.request().method() === "PUT" && /\/space\/buildings\/[^/]+$/.test(r.url()));
    await setup.getByRole("button", { name: "Save and build" }).click();
    const save = await saved;
    expect(save.ok(), `saving the building answered ${save.status()}`).toBe(true);
    await expect(setup).toHaveCount(0, { timeout: 60_000 });
    await waitForSpace(page);

    // Floor 1 from the table, then progress recorded from its panel.
    await page.getByRole("button", { name: "Table", exact: true }).click();
    const row = page.getByTestId("space-table").getByRole("row").filter({ has: page.getByText("Floor 1", { exact: true }) });
    await row.click();
    await expect(panelHeading(page)).toHaveText("Floor 1");
    // Work is assigned to the floor and none is done yet.
    await expect(panelFigure(page, "Reported")).toHaveText("0.0%");
    // The floor's colour in the scene, as its label's swatch shows it.
    const label = spaceCanvas(page).locator(`[data-node-id="${search(page).get("node")}"]`);
    const swatch = label.locator("span[title]").first();
    const colourBefore = await swatch.evaluate((el) => getComputedStyle(el).backgroundColor);
    await panel(page).getByRole("button", { name: "Record progress" }).click();
    await page.getByRole("listitem", { name: /^2\.2 / }).getByLabel("Stage reached").selectOption({ label: "Completed (100%)" });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText(/Progress update saved/)).toBeVisible();
    // The panel refreshes once the update is saved.
    await expect(panelFigure(page, "Reported")).not.toHaveText("0.0%");
    const reported = (await panelFigure(page, "Reported").textContent())!.trim();
    expect(reported).toMatch(/^\d+\.\d%$/);
    await expect(row).toContainText(reported);
    // The floor's label in the scene shows the new figure, in the new colour.
    await expect(label).toContainText(reported.replace(/\.0%$/, "%"));
    await expect.poll(() => swatch.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(colourBefore);

    // Towers added later have no outline: the view counts them and offers to add them.
    const space = (await (await page.request.get(`/api/v1/projects/${id}/space`)).json()) as { nodes: { name: string; parentId: string | null }[] };
    const parentId = space.nodes.find((n) => n.name === "Tower 1")!.parentId;
    const addTower = async (name: string, code: string) => {
      const res = await page.request.post(`/api/v1/projects/${id}/locations`, { data: { parentId, nodeType: "tower", name, code } });
      expect(res.ok(), await res.text()).toBe(true);
    };
    const add = page.getByTestId("space-add-columns");
    await addTower("Tower 2", "T-ADD-2");
    await page.reload();
    await expect(add).toHaveText("1 tower not placed - add");
    await add.click();
    await expect(setup.getByRole("complementary", { name: "Footprint" })).toContainText("Outline of Tower 2");
    await setup.getByRole("button", { name: "Close setup" }).click();
    await addTower("Tower 3", "T-ADD-3");
    await page.reload();
    await expect(add).toHaveText("2 towers not placed - add");
    await add.click();
    await expect(setup.getByRole("heading", { name: "Which tower?" })).toBeVisible();
    noErrors();
  });
});

test.describe("road", () => {
  test("layers, peel, the section cut over the seeded correction in last month's frame and today's, and fly-along", async ({ page }) => {
    test.setTimeout(SLOW(120));
    const noErrors = watchConsole(page);
    const tiles = await serveTerrainFixtures(page);
    await login(page);
    const id = await projectId(page, ROAD);
    const timeline = await spaceTimeline(page, id);
    const gap = await seededGap(page, id, timeline);
    await page.goto(`/projects/${id}/space`);
    await waitForSpace(page, { terrain: true });
    expect(tiles.terrain).toBeGreaterThan(0);

    // A layer chip hides its layer and shows it again; the URL keeps the choice.
    const chips = page.getByRole("group", { name: "Layers shown" });
    const bc = chips.getByRole("button", { name: "BC", exact: true });
    await bc.click();
    await expect(bc).toHaveAttribute("aria-pressed", "false");
    expect(search(page).getAll("layers").join(",")).not.toContain("bc");
    await bc.click();
    await expect(bc).toHaveAttribute("aria-pressed", "true");
    expect(search(page).has("layers")).toBe(false);

    // Peel the layers apart and back.
    const peel = page.getByTestId("road-peel");
    await peel.click();
    await expect(peel).toHaveAttribute("aria-pressed", "true");
    expect(search(page).get("explode")).toBe("1");
    await peel.click();
    await expect(peel).toHaveAttribute("aria-pressed", "false");

    // The section cut at the correction: last month the layer was taken out there, today it is laid again.
    await page.getByTestId("road-section").click();
    const slicer = page.getByTestId("section-slicer");
    await expect(slicer).toBeVisible();
    await slicer.getByRole("slider", { name: "Chainage" }).fill(String(gap.chainage));
    const layerRow = slicer.getByRole("row").filter({ has: page.getByRole("cell", { name: resolveLabel(gap.layer), exact: true }) });
    await scrubTo(page, timeline, lastMonthFrame(timeline).date);
    await expect(slicer).toContainText(`As of ${formatDate(lastMonthFrame(timeline).date)}`);
    await expect(layerRow.getByText("Behind plan")).toHaveCount(2);
    await expect(layerRow).not.toContainText("Done");
    await scrubTo(page, timeline, timeline.today);
    await expect(slicer).toContainText(`As of ${formatDate(timeline.today)}`);
    await expect(layerRow.getByText("Done")).toHaveCount(2);
    await slicer.getByRole("button", { name: "Close section" }).click();
    await expect(slicer).toHaveCount(0);

    // Fly along the road, then stop.
    await page.getByTestId("road-fly").click();
    const hud = page.getByTestId("fly-hud");
    await expect(hud).toBeVisible();
    const readout = hud.getByTestId("fly-chainage");
    const startedAt = (await readout.textContent())!.trim();
    await expect(readout).not.toHaveText(startedAt, { timeout: 20_000 });
    await hud.getByRole("button", { name: "Stop" }).click();
    await expect(hud).toHaveCount(0);
    await expect(page.getByTestId("road-fly")).toHaveAttribute("aria-pressed", "false");
    noErrors();
  });

  test("a new road with an imported alignment: the cross-section is set and the corridor is built", async ({ page }) => {
    test.setTimeout(SLOW(120));
    const noErrors = watchConsole(page);
    const tiles = await serveTerrainFixtures(page);
    const code = uniqueCode("R3D");
    await login(page);
    await newProject(page, "Road", code, `E2E 3D Road ${code}`);
    await page.getByRole("link", { name: "Overview" }).click();
    await page.getByRole("button", { name: "Import alignment" }).click();
    const dialog = page.getByRole("dialog");
    await page.getByLabel("Alignment file").setInputFiles(path.join(SAMPLES, "road-centreline.kml"));
    await expect(dialog.getByLabel("Line")).toHaveValue("1");
    await expect(dialog.locator(".pmis-map")).toHaveAttribute("data-ready", "true", { timeout: 20_000 });
    await dialog.getByRole("button", { name: "Save alignment" }).click();
    await expect(page.getByText(/^Alignment saved: 10\.\d+ km$/)).toBeVisible();

    await page.getByRole("link", { name: "3D view" }).click();
    const setup = page.getByTestId("road-setup");
    await expect(setup.getByRole("heading", { name: "Build your model in 1 minute" })).toBeVisible();
    await setup.getByLabel("Median", { exact: true }).fill("2");
    await setup.getByLabel("Shoulder per side").fill("1.25");
    await expect(setup).toContainText("Ready to build");
    await setup.getByRole("button", { name: "Save and build" }).click();
    await waitForSpace(page, { terrain: true });
    expect(tiles.terrain).toBeGreaterThan(0);
    await expect(page.getByRole("group", { name: "Layers shown" }).getByRole("button")).toHaveCount(5);
    noErrors();
  });
});

test("a role without BOQ view sees the BOQ tab say so, not zero work", async ({ page, browser }) => {
  test.setTimeout(SLOW(120));
  const noErrors = watchConsole(page);
  await login(page, "admin@navkar.demo");
  const id = await projectId(page, BUILDING);
  const name = `Site viewer ${uniqueCode("R")}`;
  const role = await page.request.post("/api/v1/roles", {
    data: { name, description: "Sees progress, no BOQ", allProjects: false, permissions: { projects: ["view"], locations: ["view"], progress: ["view", "create"], schedule: ["view"] }, fields: [] },
  });
  expect(role.ok(), await role.text()).toBe(true);
  const roleKey = ((await role.json()) as { key: string }).key;
  const phone = `98${String(Date.now()).slice(-8)}`;
  const member = await page.request.post("/api/v1/members", { data: { name: "Space Viewer", phone, email: `space-viewer-${phone}@navkar.demo`, role: roleKey, projectIds: [id] } });
  expect(member.ok(), await member.text()).toBe(true);
  const membershipId = ((await member.json()) as { id: string }).id;

  const viewer = await browser.newPage();
  await signInByPhone(viewer, `+91${phone}`);
  try {
    const viewerErrors = watchConsole(viewer);
    await viewer.goto(`/projects/${id}/space`);
    await waitForSpace(viewer);
    await viewer.getByRole("button", { name: "Table", exact: true }).click();
    await viewer.getByTestId("space-table").getByRole("row").filter({ has: viewer.getByText("Floor 2", { exact: true }) }).first().click();
    await expect(panelHeading(viewer)).toHaveText("Floor 2");
    await panel(viewer).getByRole("tab", { name: /^BOQ/ }).click();
    await expect(panel(viewer).getByRole("tabpanel")).toContainText("Not available for your role");
    // Progress is still there for the role.
    await panel(viewer).getByRole("tab", { name: /^Progress/ }).click();
    await expect(panel(viewer).getByRole("tabpanel")).not.toContainText("Not available for your role");
    viewerErrors();
  } finally {
    await viewer.close();
    await page.request.put(`/api/v1/members/${membershipId}/active`, { data: { active: false } });
  }
  noErrors();
});

/**
 * Screenshots at fixed camera presets. The space endpoints answer with the web fixtures (apps/web/src/features/space/
 * fixtures, fixed dates and figures), so a picture changes only when the drawing does, not with the day the suite runs
 * or with progress other specs record. Tagged @tablet: they run at the desktop and the tablet size.
 */
test.describe("screenshots @tablet", () => {
  test.beforeEach(async ({ page }) => {
    await serveTerrainFixtures(page);
    await login(page);
  });

  /**
   * Opens the space of a seeded project with its endpoints answering from the building or road fixtures, with search
   * params; waits for the first frame and moves the mouse off the canvas (no hover).
   */
  async function open(page: Page, code: typeof BUILDING | typeof ROAD, params: Record<string, string> = {}): Promise<Locator> {
    const road = code === ROAD;
    const json = (body: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    await page.route(/\/api\/v1\/projects\/[^/]+\/space(\?.*)?$/, (route) => route.fulfill(json(road ? roadModel : buildingModel)));
    await page.route(/\/api\/v1\/projects\/[^/]+\/space\/timeline(\?.*)?$/, (route) => route.fulfill(json(road ? roadTimeline : buildingTimeline)));
    await page.route(/\/api\/v1\/projects\/[^/]+\/space\/nodes\/[^/?]+(\?.*)?$/, (route) => route.fulfill(json(road ? roadNodeSummary : buildingNodeSummary)));
    // The fixtures' project id is not a real one, so the plans request of a building has to be answered here too.
    await page.route(/\/api\/v1\/projects\/[^/]+\/space\/plans(\?.*)?$/, (route) => route.fulfill(json({ placements: [], referencePoints: [] })));
    const id = await projectId(page, code);
    const q = new URLSearchParams(params).toString();
    await page.goto(`/projects/${id}/space${q ? `?${q}` : ""}`);
    const canvas = await waitForSpace(page, { terrain: road });
    await page.mouse.move(0, 0);
    return canvas;
  }

  // The camera eases to a preset; toHaveScreenshot waits until two shots in a row agree, so it waits the move out.
  const shot = { timeout: 30_000 };

  test("building: 3D iso", async ({ page }) => {
    const noErrors = watchConsole(page);
    await open(page, BUILDING);
    await expect(page).toHaveScreenshot("building-iso.png", shot);
    noErrors();
  });

  test("building: exploded with a floor selected and the panel open", async ({ page }) => {
    const noErrors = watchConsole(page);
    const floor = buildingModel.nodes.find((n) => n.name === "Floor 5")!;
    await open(page, BUILDING, { explode: "1" });
    // Selected once the camera rests (see the road close-up below).
    await canvasAtRest(page);
    await page.keyboard.press("t");
    await page.getByTestId("space-table").getByRole("row").filter({ has: page.getByText(floor.name, { exact: true }) }).click();
    await page.keyboard.press("t");
    await expect(page.getByTestId("space-table")).toHaveCount(0);
    await expect(panelHeading(page)).toHaveText("Floor 5");
    // On a tablet the slider and the mode switch sit left of the panel, never under it.
    const panelBox = (await panel(page).boundingBox())!;
    for (const control of [slider(page), page.getByRole("radiogroup", { name: "Colour by" })]) {
      const b = (await control.boundingBox())!;
      expect(b.x + b.width, "a control runs under the panel").toBeLessThanOrEqual(panelBox.x);
    }
    await expect(page).toHaveScreenshot("building-exploded-panel.png", shot);
    noErrors();
  });

  test("road: overview", async ({ page }) => {
    const noErrors = watchConsole(page);
    await open(page, ROAD);
    await expect(page).toHaveScreenshot("road-overview.png", shot);
    noErrors();
  });

  test("road: peeled close-up on a stretch", async ({ page }) => {
    const noErrors = watchConsole(page);
    const stretch = roadModel.nodes.find((n) => n.fromChainage !== null && n.toChainage !== null && n.parentId !== null && roadModel.nodes.every((c) => c.parentId !== n.id))!;
    await open(page, ROAD, { explode: "1" });
    // Selected once the camera rests on the preset: a selection is framed from where the camera looks at that moment,
    // so selecting mid-flight (as a ?node= on load can) would frame it from wherever the flight had got to.
    await canvasAtRest(page);
    await page.keyboard.press("t");
    await page.getByTestId("space-table").getByRole("row").filter({ has: page.getByText(stretch.name, { exact: true }) }).click();
    await page.keyboard.press("t");
    await expect(page.getByTestId("space-table")).toHaveCount(0);
    await expect(panelHeading(page)).toBeVisible();
    await expect(page).toHaveScreenshot("road-peeled.png", shot);
    noErrors();
  });

  test("road: section card", async ({ page }) => {
    const noErrors = watchConsole(page);
    await open(page, ROAD);
    await page.getByTestId("road-section").click();
    const slicer = page.getByTestId("section-slicer");
    await expect(slicer).toBeVisible();
    // A fixed chainage, whatever the cut's default.
    await slicer.getByRole("slider", { name: "Chainage" }).fill("1000");
    await expect(slicer).toContainText("Section at 1+000");
    await expect(slicer).toHaveScreenshot("road-section-card.png", shot);
    await expect(page).toHaveScreenshot("road-section.png", shot);
    noErrors();
  });
});
