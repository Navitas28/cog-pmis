import { expect, type Locator, type Page, test } from "@playwright/test";
import path from "node:path";
import { login, newProject, uniqueCode, watchConsole } from "./helpers";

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
  await page.getByLabel("Alignment file").setInputFiles(path.join(__dirname, "fixtures", "road-centreline.kml"));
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
