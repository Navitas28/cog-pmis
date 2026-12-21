import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Locator } from "@playwright/test";
import { cadConverterUrl } from "./converter";
import { login, pick, watchConsole } from "./helpers";

/**
 * The drawing viewer of the design module (ADR 0037, 0038), on the seeded building project. WebGL, so this runs in the
 * SwiftShader projects with the 3D space specs (playwright.config.ts): the same pixels on any machine. Drawings are
 * prepared by the CAD converter from docker compose; without it these specs skip.
 */
const SAMPLE = readFileSync(path.join(__dirname, "../services/cad-converter/test/fixtures/plan.dxf"));

/** The viewer specs need the converter; the link spec below does not. */
const skipWithoutConverter = async () => {
  const up = await fetch(`${cadConverterUrl()}/health`, { signal: AbortSignal.timeout(3_000) }).then((r) => r.ok, () => false);
  test.skip(!up, `The CAD converter is not answering at ${cadConverterUrl()}. Start it with \`docker compose up -d\` (service cad-converter).`);
};

/** Ticks only the first `count` levels in the placement form. */
async function tickLevels(form: Locator, count: number) {
  await form.getByRole("button", { name: "None" }).click();
  for (let i = 0; i < count; i++) await form.locator("fieldset").first().getByRole("checkbox").nth(i).check();
}

test.describe("design viewer", () => {
  test.beforeAll(skipWithoutConverter);

  test("a seeded DXF drawing is drawn in the browser, with layers that can be switched off", async ({ browser }) => {
    const page = await browser.newPage();
    const noErrors = watchConsole(page);
    await login(page, "pm@navkar.demo");
    await pick(page, "Switch project", "Whitefield Residences");
    await page.getByRole("link", { name: "Design", exact: true }).click();
    await page.getByRole("link", { name: "Staircase detail", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Staircase detail" })).toBeVisible();
    // Seeded drawings are prepared when the API starts; the page follows until the drawing is there.
    const viewer = page.getByTestId("cad-viewer");
    await expect(viewer).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
    await page.mouse.move(0, 0);
    await expect(viewer).toHaveScreenshot("staircase-detail.png", { timeout: 30_000 });

    // A layer switched off leaves the drawing: the picture changes.
    await page.getByRole("button", { name: /Layers \(/ }).click();
    await page.getByRole("list", { name: "Layers" }).getByLabel("STAIR").uncheck();
    await page.mouse.move(0, 0);
    await expect(viewer).not.toHaveScreenshot("staircase-detail.png", { timeout: 30_000 });
    await expect(page.getByRole("alert")).toHaveCount(0);
    noErrors();
    await page.close();
  });

  test("an uploaded DXF is prepared, then drawn; Fit brings the view back", async ({ browser }) => {
    const page = await browser.newPage();
    const noErrors = watchConsole(page);
    await login(page, "pm@navkar.demo");
    await pick(page, "Switch project", "Whitefield Residences");
    await page.getByRole("link", { name: "Design", exact: true }).click();
    await page.getByRole("button", { name: "Upload file" }).first().click();
    const form = page.getByRole("dialog");
    await form.getByLabel("File", { exact: true }).setInputFiles({ name: "site-plan.dxf", mimeType: "application/dxf", buffer: SAMPLE });
    await form.getByLabel("Name").fill(`Site plan ${Date.now()}`);
    await form.getByRole("button", { name: "Upload", exact: true }).click();
    const viewer = page.getByTestId("cad-viewer");
    await expect(viewer).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
    await expect(page.getByText("Units: millimetres")).toBeVisible();
    // Zoom in on the drawing, then Fit: the view returns to what it was.
    await page.mouse.move(0, 0);
    const fitted = await viewer.screenshot();
    await viewer.hover();
    for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -300);
    await expect(async () => expect(await viewer.screenshot()).not.toEqual(fitted)).toPass({ timeout: 10_000 });
    await page.getByRole("button", { name: "Fit the drawing to the view" }).click();
    await page.mouse.move(0, 0);
    await expect(async () => expect(await viewer.screenshot()).toEqual(fitted)).toPass({ timeout: 10_000 });
    noErrors();
    await page.close();
  });

  test("a drawing that cannot be read says why and offers the file", async ({ browser }) => {
    const page = await browser.newPage();
    await login(page, "pm@navkar.demo");
    await pick(page, "Switch project", "Whitefield Residences");
    await page.getByRole("link", { name: "Design", exact: true }).click();
    await page.getByRole("button", { name: "Upload file" }).first().click();
    const form = page.getByRole("dialog");
    await form.getByLabel("File", { exact: true }).setInputFiles({ name: "broken.dwg", mimeType: "application/acad", buffer: Buffer.from("AC1018 not a real drawing") });
    await form.getByLabel("Name").fill(`Broken ${Date.now()}`);
    await form.getByRole("button", { name: "Upload", exact: true }).click();
    await expect(page.getByText(/could not be read/)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Download broken\.dwg/ })).toBeVisible();
    await expect(page.locator("canvas")).toHaveCount(0);
    await page.close();
  });

  test("without WebGL the viewer shows the thumbnail and the download", async ({ browser }) => {
    const page = await browser.newPage();
    await login(page, "pm@navkar.demo");
    await pick(page, "Switch project", "Whitefield Residences");
    await page.getByRole("link", { name: "Design", exact: true }).click();
    await page.getByRole("link", { name: "Staircase detail", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Staircase detail" })).toBeVisible();
    await page.goto(`${page.url()}?nowebgl`);
    await expect(page.getByTestId("cad-fallback")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("img", { name: /Picture of staircase-detail\.dxf/ })).toBeVisible();
    await expect(page.getByRole("link", { name: "Download the file" })).toBeVisible();
    await expect(page.locator("canvas")).toHaveCount(0);
    await page.close();
  });
});

test.describe("design files and locations", () => {
  test("a file linked to a level shows in the level's Drawings tab, and Open in 3D selects the level", async ({ browser }) => {
    test.setTimeout(240_000);
    const page = await browser.newPage();
    const noErrors = watchConsole(page);
    await login(page, "pm@navkar.demo");
    await pick(page, "Switch project", "Whitefield Residences");
    await page.getByRole("link", { name: "Design", exact: true }).click();
    await page.getByRole("link", { name: "Staircase detail", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Staircase detail" })).toBeVisible();

    // Link it to a floor (the first one in the list).
    await page.getByRole("button", { name: /^(Link|Change links)$/ }).click();
    const floor = page.getByRole("dialog").getByRole("checkbox").nth(2);
    const name = (await floor.locator("xpath=following-sibling::span[1]").textContent())!.trim();
    await floor.check();
    await page.getByRole("button", { name: "Save links" }).click();
    const linked = page.getByRole("list", { name: /Linked locations/i });
    await expect(linked.getByRole("link", { name })).toBeVisible();
    await expect(page.getByRole("list", { name: "History" }).getByText(/Linked to a location/)).toBeVisible();

    // From the file to the 3D view with that location selected.
    await page.getByRole("link", { name: "Open in 3D" }).click();
    const panel = page.getByRole("complementary", { name: "Selected location" });
    await expect(panel.getByRole("heading", { level: 2 })).toHaveText(name, { timeout: 60_000 });
    await expect(new URL(page.url()).searchParams.get("node")).not.toBeNull();

    // The Drawings tab lists the file; following it goes back to the file page.
    await panel.getByRole("tab", { name: /Drawings/ }).click();
    await panel.getByRole("list", { name: "Drawings" }).getByRole("link", { name: /Staircase detail/ }).click();
    await expect(page.getByRole("heading", { name: "Staircase detail" })).toBeVisible();

    // Leave the seeded data as it was.
    await page.getByRole("button", { name: /^Change links$/ }).click();
    await page.getByRole("dialog").getByRole("checkbox", { checked: true }).first().uncheck();
    await page.getByRole("button", { name: "Save links" }).click();
    await expect(page.getByText(/Not linked to a location yet/)).toBeVisible();
    noErrors();
    await page.close();
  });
});

test.describe("plans on levels", () => {
  test.beforeAll(skipWithoutConverter);

  test("a drawing placed on levels is drawn on them in the 3D view, and can be taken off", async ({ browser }) => {
    test.setTimeout(300_000);
    const page = await browser.newPage();
    const noErrors = watchConsole(page);
    await login(page, "pm@navkar.demo");
    await pick(page, "Switch project", "Whitefield Residences");
    await page.getByRole("link", { name: "Design", exact: true }).click();
    await page.getByRole("link", { name: "Staircase detail", exact: true }).click();
    await expect(page.getByTestId("cad-viewer")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });

    await page.getByRole("button", { name: /^Place on / }).click();
    const form = page.getByRole("dialog");
    await expect(form.getByTestId("cad-viewer")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
    // Levels 1 to 3 of the first tower; two reference points typed, three metres apart on the drawing (millimetres) and on the building.
    await tickLevels(form, 3);
    await form.getByLabel("Drawing x of A1").fill("0");
    await form.getByLabel("Drawing y of A1").fill("0");
    await form.getByLabel("East of A1 in metres").fill("10");
    await form.getByLabel("North of A1 in metres").fill("10");
    await form.getByLabel("Drawing x of D4").fill("3000");
    await form.getByLabel("Drawing y of D4").fill("0");
    await form.getByLabel("East of D4 in metres").fill("13");
    await form.getByLabel("North of D4 in metres").fill("10");
    await form.getByRole("button", { name: "Place the plan" }).click();
    const placed = page.getByRole("list", { name: "Placements" });
    await expect(placed).toBeVisible();
    await expect(placed).toContainText("(3)");

    // In the 3D view the plan shows on the first level once the Plans toggle is on.
    await placed.getByRole("link", { name: "Show in 3D" }).click();
    await expect(page.getByTestId("space-plans")).toHaveAttribute("aria-pressed", "true", { timeout: 90_000 });
    await expect(page.getByTestId("space-canvas")).toHaveAttribute("data-ready", "true", { timeout: 90_000 });
    await page.waitForTimeout(3_000);
    await expect(page.getByTestId("space-canvas")).toHaveScreenshot("plans-on-levels.png", { timeout: 30_000, maxDiffPixelRatio: 0.02 });

    // Take it off, leaving the seeded data as it was.
    await page.goBack();
    await page.getByRole("button", { name: "Remove" }).click();
    await expect(page.getByText(/Not placed yet/)).toBeVisible();
    noErrors();
    await page.close();
  });

  test("a region mapped to a unit is drawn on its isolated level, selectable, and goes when the plan is taken off", async ({ browser }) => {
    test.setTimeout(300_000);
    const page = await browser.newPage();
    const noErrors = watchConsole(page);
    await login(page, "pm@navkar.demo");
    await pick(page, "Switch project", "Whitefield Residences");
    await page.getByRole("link", { name: "Design", exact: true }).click();
    await page.getByRole("link", { name: "Staircase detail", exact: true }).click();
    const projectId = /projects\/([^/]+)\//.exec(page.url())![1]!;
    // A unit on the first level, made through the API as a project manager would in Locations.
    // From the page itself: the browser reconnects on its own where a pooled test connection can be reset while the page loads.
    const call = (method: string, path: string, data?: unknown) =>
      page.evaluate(
        async ([m, p, d]) => {
          const res = await fetch(`/api/v1${p as string}`, { method: m as string, headers: { "content-type": "application/json" }, body: d ? JSON.stringify(d) : undefined });
          return { ok: res.ok, body: res.status === 204 ? null : await res.json().catch(() => null) };
        },
        [method, path, data] as const,
      );
    const rows = (await call("GET", `/projects/${projectId}/locations`)).body as { id: string; nodeType: string; name: string }[];
    const floors = rows.filter((r) => r.nodeType === "floor" && r.name === "Floor 1");
    const made = await call("POST", `/projects/${projectId}/locations`, { parentId: floors[0]!.id, nodeType: "unit", name: "Stair core", code: "E2E-SC" });
    expect(made.ok).toBe(true);
    const unitId = (made.body as { id: string }).id;
    await expect(page.getByTestId("cad-viewer")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });

    await page.getByRole("button", { name: /^Place on / }).click();
    const form = page.getByRole("dialog");
    await expect(form.getByTestId("cad-viewer")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
    await tickLevels(form, 2);
    await form.getByLabel("Drawing x of A1").fill("0");
    await form.getByLabel("Drawing y of A1").fill("0");
    // The tower keeps the reference points an earlier plan set: only a new name asks where it is.
    if (await form.getByLabel("East of A1 in metres").count()) {
      await form.getByLabel("East of A1 in metres").fill("10");
      await form.getByLabel("North of A1 in metres").fill("10");
    }
    await form.getByLabel("Drawing x of D4").fill("3000");
    await form.getByLabel("Drawing y of D4").fill("0");
    if (await form.getByLabel("East of D4 in metres").count()) {
      await form.getByLabel("East of D4 in metres").fill("13");
      await form.getByLabel("North of D4 in metres").fill("10");
    }
    await form.getByRole("button", { name: "Place the plan" }).click();
    await expect(page.getByRole("list", { name: "Placements" })).toBeVisible();

    // Every layer holds rooms here; the biggest outline becomes the unit.
    await page.getByRole("button", { name: "Map regions" }).click();
    const map = page.getByRole("dialog");
    await expect(map.getByLabel(/^Role of /).first()).toBeVisible({ timeout: 30_000 });
    for (const select of await map.getByLabel(/^Role of /).all()) await select.selectOption("regions");
    const node = map.getByLabel(/^Node for /).first();
    await expect(node).toBeVisible({ timeout: 30_000 });
    await node.selectOption(unitId);
    await map.getByRole("button", { name: "Save and draw the shapes" }).click();
    await expect(page.getByText(/shaped/).first()).toBeVisible({ timeout: 30_000 });
    await map.getByRole("button", { name: "Close", exact: true }).last().click();

    // Selecting the unit shows its level with the region drawn, and the panel is the unit's.
    await page.goto(`/projects/${projectId}/space?node=${unitId}`);
    const panel = page.getByRole("complementary", { name: "Selected location" });
    await expect(panel.getByRole("heading", { level: 2 })).toHaveText("Stair core", { timeout: 90_000 });
    await expect(page.getByTestId("space-canvas")).toHaveAttribute("data-ready", "true", { timeout: 90_000 });
    await page.waitForTimeout(3_000);
    await expect(page.getByTestId("space-canvas")).toHaveScreenshot("region-on-level.png", { timeout: 30_000, maxDiffPixelRatio: 0.02 });

    // Taking the plan off takes the shape with it: the unit stays, with no shape.
    await page.goto(`/projects/${projectId}/design`);
    await page.getByRole("link", { name: "Staircase detail", exact: true }).click();
    await page.getByRole("button", { name: "Remove" }).click();
    await expect(page.getByText(/Not placed yet/)).toBeVisible();
    const model = (await call("GET", `/projects/${projectId}/space`)).body as { nodes: { id: string; shape: unknown }[] };
    expect(model.nodes.find((n) => n.id === unitId)!.shape).toBeNull();
    // Leave the seeded project as it was.
    expect((await call("DELETE", `/projects/${projectId}/locations/${unitId}`)).ok).toBe(true);
    noErrors();
    await page.close();
  });

  test("a room is picked inside on the drawing, listed in the mapping, and removed", async ({ browser }) => {
    test.setTimeout(300_000);
    const page = await browser.newPage();
    await login(page, "pm@navkar.demo");
    await pick(page, "Switch project", "Whitefield Residences");
    await page.getByRole("link", { name: "Design", exact: true }).click();
    await page.getByRole("link", { name: "Staircase detail", exact: true }).click();
    await expect(page.getByTestId("cad-viewer")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
    await page.getByRole("button", { name: /^Place on / }).click();
    const form = page.getByRole("dialog");
    await expect(form.getByTestId("cad-viewer")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
    await tickLevels(form, 1);
    await form.getByLabel("Drawing x of A1").fill("0");
    await form.getByLabel("Drawing y of A1").fill("0");
    await form.getByLabel("Drawing x of D4").fill("3000");
    await form.getByLabel("Drawing y of D4").fill("0");
    if (await form.getByLabel("East of A1 in metres").count()) {
      await form.getByLabel("East of A1 in metres").fill("10");
      await form.getByLabel("North of A1 in metres").fill("10");
    }
    if (await form.getByLabel("East of D4 in metres").count()) {
      await form.getByLabel("East of D4 in metres").fill("13");
      await form.getByLabel("North of D4 in metres").fill("10");
    }
    await form.getByRole("button", { name: "Place the plan" }).click();
    await expect(page.getByRole("list", { name: "Placements" })).toBeVisible();

    await page.getByRole("button", { name: "Map regions" }).click();
    const map = page.getByRole("dialog");
    await map.getByText("Pick rooms by clicking inside them").click();
    const viewer = map.getByTestId("cad-viewer");
    await expect(viewer).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
    // The layers that look like walls and structure are chosen to begin with; a click inside the stair finds a room.
    await viewer.click();
    await expect(map.getByLabel("Name of the room")).toBeVisible({ timeout: 15_000 });
    await map.getByLabel("Name of the room").fill("Stair hall");
    await map.getByRole("button", { name: "Add this room" }).click();
    await expect(map.getByRole("row", { name: /Stair hall/ })).toBeVisible({ timeout: 15_000 });
    await map.getByRole("button", { name: /Remove picked room Stair hall/ }).click();
    await expect(map.getByRole("row", { name: /Stair hall/ })).toHaveCount(0);

    await map.getByRole("button", { name: "Close", exact: true }).last().click();
    await page.getByRole("button", { name: "Remove" }).click();
    await expect(page.getByText(/Not placed yet/)).toBeVisible();
    await page.close();
  });
});

