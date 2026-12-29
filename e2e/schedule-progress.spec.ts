import { expect, test } from "@playwright/test";
import path from "node:path";
import { buildingTower, importBoq, roadStretches, importScheduleAndFreeze, login, newProject, PNG, spread, tileValue, SAMPLES, watchConsole, uniqueCode } from "./helpers";

test("building: import schedule, freeze baseline, record floor progress with a photo", async ({ page }) => {
  // A whole journey (project, BOQ import, spreading, schedule import, baseline, progress with photos and their
  // processing): on a busy machine running the suite in parallel it takes about a minute without any step stalling.
  test.setTimeout(150_000);
  const noErrors = watchConsole(page);
  const code = uniqueCode("BLD");
  await login(page);
  await newProject(page, "Building", code, `E2E Schedule ${code}`);

  const row = (name: string) => page.getByRole("group", { name, exact: true });
  await buildingTower(page);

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
  // Photos go straight to object storage; the server reads time and position from the JPEG's EXIF data.
  await page.getByLabel("Add photos").setInputFiles({ name: "floor1-slab.png", mimeType: "image/png", buffer: PNG });
  await page.getByLabel("Add photos").setInputFiles(path.join(__dirname, "fixtures", "site-photo.jpg"));
  // The drawer is named by its title.
  const drawer = page.getByRole("dialog", { name: "Record progress update" });
  await expect(drawer.getByRole("img", { name: "floor1-slab.png" })).toBeVisible();
  await expect(drawer.getByRole("img", { name: "site-photo.jpg" })).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  // Photos are processed on the server (thumbnail and preview); allow for a busy local S3 server.
  const saved = page.getByRole("status").filter({ hasText: "Progress update saved: 2 entries, 2 photos" });
  await expect(saved).toBeVisible({ timeout: 20_000 });
  // A toast never takes a click meant for what is under it (a drawer's Save button sat right under them).
  const box = (await saved.boundingBox())!;
  expect(await page.evaluate(([x, y]) => !!document.elementFromPoint(x!, y!)?.closest('[role="status"]'), [box.x + box.width / 2, box.y + box.height / 2])).toBe(false);

  await expect(row("Floor 1")).toContainText("%");
  await expect(row("Floor 1")).not.toContainText("0.0%");
  await expect(page.getByRole("img", { name: "floor1-slab.png" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Open photo site-photo.jpg" }).first().click();
  const viewer = page.getByRole("dialog", { name: "Photo viewer" });
  await expect(viewer.getByRole("img", { name: "site-photo.jpg" })).toBeVisible();
  await expect(viewer).toContainText("Taken 9 Dec 2026");
  await expect(viewer).toContainText("12.97517, 77.58900");
  await expect(viewer).toContainText("1200 x 900 px");
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  // Project achieved progress (and the S-curve built from the same entries) moved off zero.
  await expect(tileValue(page, "Achieved")).not.toHaveText("0.0%");

  // Project progress on the overview moves too.
  await page.getByRole("link", { name: "Overview" }).click();
  await expect(page.getByText("Physical S-curve")).toBeVisible();
  await expect(page.getByText(/Planned [\d.]+% by today/)).toBeVisible();
  await expect(tileValue(page, "Progress")).not.toHaveText("0.0%");
  // The geotagged photo is pinned on the site map.
  await expect(page.locator(".pmis-map").first()).toHaveAttribute("data-ready", "true", { timeout: 20_000 });
  await expect(page.getByText("Photo (1)")).toBeVisible();
  noErrors();
});

test("road: import MS Project schedule, record a layer over a chainage range", async ({ page }) => {
  const noErrors = watchConsole(page);
  const code = uniqueCode("RD");
  await login(page);
  await newProject(page, "Road", code, `E2E Road Schedule ${code}`);
  await roadStretches(page);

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

/** Backlog D1: a range correction takes a stretch out of the done work; the map and quantity follow, the history keeps both. */
test("road: remove a chainage range with a reason, and the map and quantity show only what is left", async ({ page }) => {
  const noErrors = watchConsole(page);
  const code = uniqueCode("RD");
  const row = (name: string) => page.getByRole("group", { name, exact: true });
  await login(page);
  await newProject(page, "Road", code, `E2E Road Correction ${code}`);
  await roadStretches(page);
  await importBoq(page, "sample-road-boq.xlsx");
  await spread(page, "B2", "Package 1", "Stretch", "WMM");

  await page.getByRole("link", { name: "Overview" }).click();
  await page.getByRole("button", { name: "Import alignment" }).click();
  await page.getByLabel("Alignment file").setInputFiles(path.join(SAMPLES, "road-centreline.kml"));
  await page.getByRole("dialog").getByRole("button", { name: "Save alignment" }).click();
  await expect(page.getByText(/^Alignment saved/)).toBeVisible();

  const recordRange = async (from: string, to: string, change: "Done" | "Remove (correction)", reason?: string) => {
    await page.getByRole("button", { name: "Record progress update" }).click();
    await page.getByRole("combobox", { name: /^Work/ }).selectOption({ label: "WMM: B2 Wet mix macadam" });
    await page.getByLabel("From chainage").fill(from);
    await page.getByLabel("To chainage").fill(to);
    await page.getByRole("combobox", { name: "Change" }).selectOption({ label: change });
    if (reason) await page.getByLabel("Reason for the correction *").fill(reason);
    await page.getByRole("button", { name: "Save", exact: true }).click();
  };
  await page.getByRole("link", { name: "Progress" }).click();
  await recordRange("2+000", "3+000", "Done");
  await expect(page.getByText("Progress update saved: 2 entries")).toBeVisible();

  // A removal without a reason is not sent: the reason is required.
  await page.getByRole("button", { name: "Record progress update" }).click();
  await page.getByRole("combobox", { name: "Change" }).selectOption({ label: "Remove (correction)" });
  await expect(page.getByLabel("Reason for the correction *")).toHaveAttribute("required", "");
  await page.getByRole("button", { name: "Cancel" }).click();

  await recordRange("2+500", "3+000", "Remove (correction)", "Failed density test, to be relaid");
  await expect(page.getByText("Progress update saved: 1 entry")).toBeVisible();

  // Both entries stay in the history; the removal shows as a range correction with its reason.
  const history = page.getByRole("listitem").filter({ hasText: "B2 Wet mix macadam" });
  await expect(history).toHaveCount(3);
  const removal = history.filter({ hasText: "Removed 2+500 to 3+000" });
  await expect(removal).toContainText("Range correction");
  await expect(removal).toContainText('"Failed density test, to be relaid"');
  await expect(removal).toContainText("-2,250 m3");
  await expect(history.filter({ hasText: /· 2\+500 to 3\+000/ })).toContainText("+2,250 m3");
  await expect(history.filter({ hasText: /· 2\+000 to 2\+500/ })).toContainText("+2,250 m3");

  // Quantity: 500 m of the first 2.5 km stretch is done, nothing of the second.
  await expect(row("0+000 to 2+500")).toContainText("20.0%");
  await expect(row("2+500 to 5+000")).toContainText("0.0%");

  // Map: only 2+000 to 2+500 is drawn as done on the WMM layer, on both sides.
  const linear = page.waitForResponse((r) => r.url().includes("/progress/linear") && r.ok());
  await page.getByRole("link", { name: "Overview" }).click();
  const body = (await (await linear).json()) as { features: { features: { properties: { kind: string; layer: string | null; lane?: string; from: number; to: number } }[] } };
  const done = body.features.features.filter((f) => f.properties.kind === "done" && f.properties.layer === "wmm").map((f) => `${f.properties.lane} ${f.properties.from}-${f.properties.to}`);
  expect(done.sort()).toEqual(["lhs 2000-2500", "rhs 2000-2500"]);
  await expect(page.getByRole("tab", { name: "WMM 5%" })).toBeVisible();
  await expect(page.locator(".pmis-map").filter({ has: page.getByRole("region", { name: "Road map" }) })).toHaveAttribute("data-ready", "true", { timeout: 20_000 });

  noErrors();
});

/** Two packages of one project that both start at 0+000: a range is recorded only at the location chosen. */
test("road: a chainage range is recorded in the chosen package only", async ({ page }) => {
  const noErrors = watchConsole(page);
  const code = uniqueCode("RD");
  await login(page);
  await newProject(page, "Road", code, `E2E Two Packages ${code}`);
  const projectId = /projects\/([0-9a-f-]{36})/.exec(page.url())![1]!;
  const api = async <T>(method: "get" | "post", url: string, data?: object) => {
    const r = await page.request[method](`/api/v1/projects/${projectId}${url}`, data ? { data } : undefined);
    expect(r.ok(), `${method} ${url}: ${await r.text()}`).toBe(true);
    return (await r.json()) as T;
  };
  const item = await api<{ id: string }>("post", "/boq/items", { code: "W1", name: "Wet mix macadam", unit: "cum", quantity: 200, rate: 100 });
  for (const name of ["North bypass", "South bypass"]) {
    const place = await api<{ id: string }>("post", "/locations", { nodeType: "package", name, code: name, fromChainage: 0, toChainage: 1000 });
    await api("post", "/allocations", { boqItemId: item.id, locationNodeId: place.id, quantity: 100, layer: "wmm", fromChainage: 0, toChainage: 1000 });
  }
  await page.reload();
  await page.getByRole("link", { name: "Progress" }).click();
  await page.getByRole("button", { name: "Record progress update" }).click();
  const drawer = page.getByRole("dialog", { name: "Record progress update" });
  const location = drawer.getByRole("combobox", { name: /^Location/ });
  await expect(location).toHaveValue("");
  await expect(location).toHaveAttribute("required", "");
  await location.selectOption({ label: "North bypass" });
  await drawer.getByRole("combobox", { name: /^Work/ }).selectOption({ label: "WMM: W1 Wet mix macadam" });
  await drawer.getByLabel("From chainage").fill("0+000");
  // Past the end of the package: refused, not cut short without a word.
  await drawer.getByLabel("To chainage").fill("1+500");
  await drawer.getByRole("button", { name: "Save", exact: true }).click();
  await expect(drawer.getByText("The range goes past North bypass (0+000 to 1+000)")).toBeVisible();
  await drawer.getByLabel("To chainage").fill("0+500");
  await drawer.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Progress update saved: 1 entry")).toBeVisible();
  const done = (await api<{ locationName: string; doneQuantity: string }[]>("get", "/allocations")).map((a) => [a.locationName, Number(a.doneQuantity)]);
  expect(done.sort()).toEqual([["North bypass", 50], ["South bypass", 0]]);
  noErrors();
});
