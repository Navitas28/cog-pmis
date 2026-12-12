import { expect, test } from "@playwright/test";
import path from "node:path";
import { buildingTower, importBoq, roadStretches, importScheduleAndFreeze, login, newProject, PNG, spread, tileValue, watchConsole, uniqueCode } from "./helpers";

test("building: import schedule, freeze baseline, record floor progress with a photo", async ({ page }) => {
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
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByRole("img", { name: "floor1-slab.png" })).toBeVisible();
  await expect(drawer.getByRole("img", { name: "site-photo.jpg" })).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  // Photos are processed on the server (thumbnail and preview); allow for a busy local S3 server.
  await expect(page.getByText("Progress update saved: 2 entries, 2 photos")).toBeVisible({ timeout: 20_000 });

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
