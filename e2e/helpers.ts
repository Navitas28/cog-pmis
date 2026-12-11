import { expect, type Page } from "@playwright/test";
import path from "node:path";

export async function login(page: Page, email = "pm@navkar.demo") {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("demo1234");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Portfolio", exact: true })).toBeVisible();
}

/** Fails the test on any browser console error or uncaught exception. */
export function watchConsole(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  return () => expect(errors, "browser console errors").toEqual([]);
}

export const SAMPLES = path.join(__dirname, "../docs/samples");
/** A tiny but real PNG (1x1 pixel), so the browser can show the thumbnail. */
export const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

/** The value line of a stat tile, found by its label. */
export const tileValue = (page: Page, label: string) => page.locator("p", { hasText: new RegExp(`^${label}$`) }).locator("xpath=following-sibling::p[1]");

export async function newProject(page: Page, kind: "Building" | "Road", code: string, name: string) {
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("button", { name: new RegExp(`^${kind}`) }).click();
  await page.getByLabel("Project name").fill(name);
  await page.getByLabel("Project code").fill(code);
  if (kind === "Road") await page.getByLabel("Length (km)").fill("10");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name: "Locations", exact: true })).toBeVisible();
}

export async function importBoq(page: Page, file: string) {
  await page.getByRole("link", { name: "BOQ" }).click();
  await page.getByRole("button", { name: "Import Excel" }).first().click();
  await page.locator('input[type="file"]').setInputFiles(path.join(SAMPLES, file));
  await page.getByRole("button", { name: "Check rows" }).click();
  await page.getByRole("button", { name: /Import \d+ items/ }).click();
  await expect(page.getByText(/BOQ imported/)).toBeVisible();
}

export async function spread(page: Page, code: string, under: string, type: string, layer?: string) {
  const gridRow = page.locator(".ag-row", { has: page.getByRole("gridcell", { name: code, exact: true }) }).first();
  await gridRow.locator('[col-id="assigned"] button').click();
  await page.getByLabel("Under").selectOption({ label: under });
  await page.getByLabel("Spread over every").selectOption({ label: type });
  if (layer) await page.getByLabel("Layer").selectOption({ label: layer });
  await page.getByRole("button", { name: /^Spread/ }).click();
  await expect(page.getByText("Fully assigned")).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
}

