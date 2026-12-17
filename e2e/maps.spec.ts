import { expect, type Locator, type Page, test } from "@playwright/test";
import path from "node:path";
import { login, newProject, uniqueCode, SAMPLES, watchConsole } from "./helpers";

/** Waits until the map and its base map have loaded. */
async function mapReady(map: Locator) {
  await expect(map).toHaveAttribute("data-ready", "true", { timeout: 20_000 });
}

/** Moves the mouse across the middle of the map until the chainage readout appears. */
async function hoverRoad(page: Page, map: Locator) {
  const readout = map.getByRole("status", { name: "Chainage" });
  // A few passes, in case the line is still being drawn after the map reported ready.
  for (let pass = 0; pass < 3; pass++) {
    const box = (await map.boundingBox())!;
    for (let y = 0.3; y <= 0.7; y += 0.1) {
      for (let x = 0.05; x <= 0.95; x += 0.02) {
        await page.mouse.move(box.x + box.width * x, box.y + box.height * y);
        if (await readout.isVisible()) return readout;
      }
    }
    await page.waitForTimeout(500);
  }
  throw new Error("The chainage readout never appeared");
}

test("road: import the centreline from KML, read chainage on the map, switch base maps and measure", async ({ page }) => {
  const noErrors = watchConsole(page);
  const code = uniqueCode("RD");
  await login(page);
  await newProject(page, "Road", code, `E2E Road Map ${code}`);
  await page.getByRole("link", { name: "Overview" }).click();
  await expect(page.getByText("No alignment yet")).toBeVisible();

  await page.getByRole("button", { name: "Import alignment" }).click();
  const dialog = page.getByRole("dialog");
  await page.getByLabel("Alignment file").setInputFiles(path.join(SAMPLES, "road-centreline.kml"));
  // The file holds two lines; the one closest to the 10 km chainage length is chosen.
  await expect(dialog.getByLabel("Line")).toHaveValue("1");
  await expect(dialog.getByText("Line length")).toBeVisible();
  await expect(dialog.getByText(/^[+-]0\.\d%$/)).toBeVisible();
  // The access track is far too short.
  await dialog.getByLabel("Line").selectOption({ index: 0 });
  await expect(dialog.getByText(/must be within 5%/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Save alignment" })).toBeDisabled();
  await dialog.getByLabel("Line").selectOption({ index: 1 });
  // The file was drawn from the far end.
  await dialog.getByRole("button", { name: "Reverse direction" }).click();
  await expect(dialog.getByRole("button", { name: "Direction reversed" })).toBeVisible();
  await mapReady(dialog.locator(".pmis-map"));
  await dialog.getByRole("button", { name: "Save alignment" }).click();
  await expect(page.getByText(/^Alignment saved: 10\.\d+ km$/)).toBeVisible();

  await expect(dialog).toBeHidden();
  const map = page.locator(".pmis-map").filter({ has: page.getByRole("region", { name: "Road map" }) });
  await mapReady(map);
  await map.scrollIntoViewIfNeeded();
  const readout = await hoverRoad(page, map);
  await expect(readout).toHaveText(/^Chainage \d+\+\d{3} · /);

  await map.getByRole("radio", { name: "Satellite" }).click();
  await expect(map).toHaveAttribute("data-basemap", "satellite");
  await map.getByRole("radio", { name: "Streets" }).click();
  await expect(map).toHaveAttribute("data-basemap", "streets");
  // Overlays survive the base map change.
  await expect(await hoverRoad(page, map)).toBeVisible();

  await map.getByRole("button", { name: "Layers" }).click();
  await expect(map.getByRole("group", { name: "Map layers" }).getByLabel("km posts")).toBeChecked();
  await map.getByRole("button", { name: "Layers" }).click();

  // Measure a distance with two clicks.
  await map.getByRole("button", { name: "Measure distance" }).click();
  const box = (await map.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.5);
  await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.5);
  await expect(map.getByRole("status", { name: "Measurement" })).toContainText(/\d+(\.\d+)? (m|km)/);
  await page.keyboard.press("Escape");
  await expect(map.getByRole("status", { name: "Measurement" })).toBeHidden();
  await map.getByRole("radio", { name: "Map" }).click();
  noErrors();
});

test("building: draw the site boundary, see it on the portfolio map", async ({ page }) => {
  const noErrors = watchConsole(page);
  const code = uniqueCode("BLD");
  await login(page);
  await newProject(page, "Building", code, `E2E Site Map ${code}`);
  await page.getByRole("link", { name: "Overview" }).click();
  const map = page.locator(".pmis-map").first();
  await mapReady(map);
  await map.scrollIntoViewIfNeeded();
  await expect(map.getByText("No site location yet")).toBeVisible();

  await map.getByRole("button", { name: "Set location" }).first().click();
  const editor = map.getByRole("group", { name: "Site location editor" });
  await editor.getByLabel("Coordinates").fill("12.9716, 77.5946");
  await editor.getByRole("button", { name: "Go" }).click();
  await expect(editor).toContainText("Pin at 12.971600, 77.594600");
  await editor.getByRole("radio", { name: "Boundary" }).click();
  await page.waitForTimeout(2500); // let the fly-to finish
  const box = (await map.boundingBox())!;
  const at = (x: number, y: number) => ({ x: box.x + box.width * x, y: box.y + box.height * y });
  for (const [x, y] of [
    [0.4, 0.2],
    [0.6, 0.2],
    [0.6, 0.45],
  ]) {
    const p = at(x!, y!);
    await page.mouse.click(p.x, p.y);
  }
  const last = at(0.4, 0.45);
  await page.mouse.click(last.x, last.y);
  await page.mouse.dblclick(last.x, last.y);
  await expect(editor).toContainText(/Boundary of 4 corners, [\d.,]+ (m²|ha)/);
  await editor.getByRole("button", { name: "Save location" }).click();
  await expect(page.getByText("Site location saved")).toBeVisible();
  await expect(map.getByRole("button", { name: "Edit location" })).toBeVisible();

  await page.getByRole("link", { name: "Portfolio" }).click();
  const portfolio = page.getByRole("region", { name: "Portfolio map" });
  await expect(portfolio).toBeVisible();
  await mapReady(page.locator(".pmis-map").first());
  noErrors();
});

test("the map's own buttons pass under the page header when the page scrolls", async ({ page }) => {
  await login(page);
  const map = page.locator(".pmis-map").first();
  await mapReady(map);
  const header = page.locator("main header").first();
  const switcher = map.getByRole("radiogroup", { name: "Base map" });
  // Scroll until the base map switcher sits under the sticky header.
  const [switcherTop, headerBottom] = [(await switcher.boundingBox())!.y, (await header.boundingBox())!.y + (await header.boundingBox())!.height];
  await page.locator("main").evaluate((el, by) => el.scrollBy(0, by), switcherTop - headerBottom + 40);
  await expect.poll(async () => (await switcher.boundingBox())!.y).toBeLessThan(headerBottom - 20);
  const box = (await switcher.boundingBox())!;
  const onTop = await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest("header") !== null, [box.x + box.width / 2, box.y + box.height / 2]);
  expect(onTop, "the header covers the map's buttons").toBe(true);
});

type LngLat = [number, number];
/** Middle of a box the way a web map centres it (Web Mercator), so a click at the map's centre lands on it. */
function mercatorMiddle(coords: LngLat[]): LngLat {
  const xs = coords.map((c) => c[0]);
  const ys = coords.map((c) => Math.log(Math.tan(Math.PI / 4 + (c[1] * Math.PI) / 360)));
  const y = (Math.min(...ys) + Math.max(...ys)) / 2;
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.atan(Math.sinh(y)) * 180) / Math.PI];
}

/** Clicks the middle of the map's canvas, where the map was centred on the project. */
async function clickMiddle(page: Page, map: Locator) {
  const box = (await map.locator("canvas").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/**
 * Backlog D2: Photon sends the GPS position of the frame. An observation with a position and no chainage range is drawn
 * where the frame was taken, on a road map and on a building site map alike.
 */
test("an AI observation with GPS and no chainage shows on the road map and the building site map", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page, "admin@navkar.demo");
  const api = async <T>(method: "post" | "put", url: string, data: object) => {
    const r = await page.request[method](`/api/v1${url}`, { data });
    expect(r.ok(), `${method} ${url}: ${await r.text()}`).toBe(true);
    return (await r.json()) as T;
  };
  const key = (await api<{ key: string }>("post", "/api-keys", { name: `Photon GPS ${uniqueCode("K")}` })).key;
  /** A project with one piece of work, and Photon's observation of it seen at `at`. */
  const observeAt = async (projectId: string, nodeId: string, itemName: string, at: LngLat, allocation: object = {}) => {
    const item = await api<{ id: string }>("post", `/projects/${projectId}/boq/items`, { name: itemName, unit: "m3", quantity: 100, rate: 1000 });
    const alloc = await api<{ id: string }>("post", `/projects/${projectId}/allocations`, { boqItemId: item.id, locationNodeId: nodeId, quantity: 100, ...allocation });
    const r = await page.request.post("/api/v1/observations", {
      headers: { authorization: `Bearer ${key}` },
      data: {
        idempotencyKey: uniqueCode("GPS"),
        projectId,
        locationNodeId: nodeId,
        allocationId: alloc.id,
        estimatedPercent: 35,
        confidence: 0.9,
        modelName: "photon-structure",
        modelVersion: "2.3.1",
        capturedAt: new Date(Date.now() - 60_000).toISOString(),
        position: { lng: at[0], lat: at[1], accuracyM: 5 },
      },
    });
    expect(r.status(), await r.text()).toBe(201);
  };

  // Road: a centreline that bends, so the middle of the map is off the road, where the camera stood.
  const roadCode = uniqueCode("RD");
  const road = await api<{ id: string }>("post", "/projects", { code: roadCode, name: `E2E GPS Road ${roadCode}`, vertical: "road", lengthM: 5000 });
  const line: LngLat[] = [];
  for (let m = 0; m <= 2500; m += 100) line.push([76.6 + m / 108_900, 12.3]);
  for (let m = 100; m <= 2500; m += 100) line.push([76.6 + 2500 / 108_900, 12.3 + m / 110_600]);
  await api("put", `/projects/${road.id}/spatial/alignment`, { geometry: { type: "LineString", coordinates: line } });
  const pkg = await api<{ id: string }>("post", `/projects/${road.id}/locations`, { nodeType: "package", name: "Package 1" });
  const stretch = await api<{ id: string }>("post", `/projects/${road.id}/locations`, { parentId: pkg.id, nodeType: "stretch", name: "Stretch 1", fromChainage: 0, toChainage: 5000 });
  await observeAt(road.id, stretch.id, "Embankment", mercatorMiddle(line), { fromChainage: 0, toChainage: 5000 });

  await page.goto(`/projects/${road.id}`);
  const roadMap = page.locator(".pmis-map").filter({ has: page.getByRole("region", { name: "Road map" }) });
  await mapReady(roadMap);
  await roadMap.scrollIntoViewIfNeeded();
  await roadMap.getByRole("button", { name: "Layers" }).click();
  await expect(roadMap.getByRole("group", { name: "Map layers" }).getByLabel("AI observations (1)")).toBeChecked();
  await roadMap.getByRole("button", { name: "Layers" }).click();
  await expect(page.getByText("AI observation", { exact: true })).toBeVisible();
  await clickMiddle(page, roadMap);
  const roadPopup = roadMap.locator(".maplibregl-popup");
  await expect(roadPopup).toContainText(/AI: [\d.]+ Embankment/);
  await expect(roadPopup).toContainText("Placed by GPS ± 5 m");
  await expect(roadPopup.getByRole("link", { name: "Review AI observations" })).toBeVisible();

  // Building: the frame was taken in the middle of the site boundary.
  const bldCode = uniqueCode("BLD");
  const building = await api<{ id: string }>("post", "/projects", { code: bldCode, name: `E2E GPS Site ${bldCode}`, vertical: "building" });
  const ring: LngLat[] = [
    [77.594, 12.971],
    [77.5952, 12.971],
    [77.5952, 12.972],
    [77.594, 12.972],
    [77.594, 12.971],
  ];
  await api("put", `/projects/${building.id}/spatial/site`, { geometry: { type: "Polygon", coordinates: [ring] } });
  const site = await api<{ id: string }>("post", `/projects/${building.id}/locations`, { nodeType: "site", name: "Main site" });
  await observeAt(building.id, site.id, "Excavation", mercatorMiddle(ring));

  await page.goto(`/projects/${building.id}`);
  const siteMap = page.locator(".pmis-map").filter({ has: page.getByRole("region", { name: "Site map" }) });
  await mapReady(siteMap);
  await siteMap.scrollIntoViewIfNeeded();
  await expect(page.getByText("AI observation", { exact: true })).toBeVisible();
  await clickMiddle(page, siteMap);
  const sitePopup = siteMap.locator(".maplibregl-popup");
  await expect(sitePopup).toContainText(/AI: [\d.]+ Excavation/);
  await expect(sitePopup).toContainText("Main site");
  await expect(sitePopup).toContainText("AI 35.0% · site 0.0% · confidence 90%");
  noErrors();
});
