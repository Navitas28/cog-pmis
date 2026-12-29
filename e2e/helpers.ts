import { expect, type Page, test } from "@playwright/test";
import { readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEMO_PASSWORD, demoUser } from "../apps/api/src/db/seed/users";
import { CONVERTER_ABSENT, converterUrl } from "./converter";

/**
 * Signs a demo user in the way they would (ADR 0016): with the code for their phone, which the login screen shows
 * because demo companies never get a real SMS, or with email and password for an admin without a phone.
 */
export async function login(page: Page, email = "pm@navkar.demo") {
  const user = demoUser(email);
  if (!user.phone) {
    await page.goto("/login");
    await page.getByRole("button", { name: "Company admin? Use email and password" }).click();
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(DEMO_PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
  } else {
    await signInByPhone(page, user.phone);
  }
  await expect(page.getByRole("heading", { name: "Portfolio", exact: true })).toBeVisible();
}

/**
 * Signs in on the login screen with the code for `phone` (in +91 form), which a demo company shows on screen (ADR 0016),
 * and waits to leave the login screen. A page already on the login screen stays there, keeping its `?next=`. Test files
 * run in parallel workers that sign the same people in: one sign-in per phone at a time, as a person would, since a
 * second code for the same phone within the resend wait is refused.
 */
export async function signInByPhone(page: Page, phone: string) {
  if (!/^\+91\d{10}$/.test(phone)) throw new Error(`signInByPhone takes a +91 number, not "${phone}"`);
  if (!page.url().includes("/login")) await page.goto("/login");
  await oneAtATime(`login-${phone}`, async () => {
    await page.getByLabel("Mobile number").fill(phone);
    await page.getByRole("button", { name: "Send code" }).click();
    await page.getByRole("button", { name: "Use code" }).click();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).not.toHaveURL(/\/login$/);
  });
}

/**
 * Runs `fn` while holding a lock file shared by all Playwright workers of this stack. The holder touches the lock while
 * `fn` runs, however long that takes on a busy machine; a lock untouched for a minute is stale (its worker died).
 * The time a test waits for the lock is added to its timeout.
 */
export async function oneAtATime(name: string, fn: () => Promise<void>) {
  const lock = path.join(tmpdir(), `pmis-${process.env.E2E_DATABASE || "pmis_e2e"}-${name}.lock`);
  const waitFrom = Date.now();
  for (;;) {
    try {
      await writeFile(lock, String(process.pid), { flag: "wx" });
      break;
    } catch {
      const age = await stat(lock).then((s) => Date.now() - s.mtimeMs, () => 0);
      if (age > 60_000) await rm(lock, { force: true });
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  // Time spent waiting for another test's turn is not this test's: its timeout grows by it.
  const waited = Date.now() - waitFrom;
  if (waited > 1_000) test.info().setTimeout(test.info().timeout + waited);
  const heartbeat = setInterval(() => {
    const now = new Date();
    utimes(lock, now, now).catch(() => {});
  }, 10_000);
  try {
    await fn();
  } finally {
    clearInterval(heartbeat);
    await rm(lock, { force: true });
  }
}

/**
 * Fails the test on any browser console error or uncaught exception. `expected` lists errors the test causes on
 * purpose (a refused request it then checks the message of).
 */
export function watchConsole(page: Page, expected: RegExp[] = []) {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && !expected.some((e) => e.test(m.text())) && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  return () => expect(errors, "browser console errors").toEqual([]);
}

/**
 * Skips the current test when the schedule converter (ADR 0025) is down, saying how to start it (e2e/global-setup.ts
 * checks it once per run). For tests that upload MPP, XER, P6 XML or MPX files; MS Project XML needs no converter.
 */
export function needsConverter() {
  test.skip(!!process.env[CONVERTER_ABSENT], `The schedule converter is not running at ${converterUrl()}; start it with \`docker compose up -d\` to run this test.`);
}

/** Today at the site of every e2e project (Asia/Kolkata, the default), as the API reads it: never the UTC date. */
export const siteToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/**
 * A unique project code, so a test can run again against the same stack (Playwright UI mode, --repeat-each).
 * Each `npm run e2e` starts from a fresh database, so nothing needs cleaning up afterwards.
 */
export const uniqueCode = (prefix: string) => `${prefix}-${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 5).toUpperCase()}`;

/** Chooses an option in a styled dropdown (components/dropdown.tsx), found by its accessible name. */
export async function pick(page: Page, name: string, option: string | RegExp) {
  await page.getByRole("combobox", { name, exact: true }).click();
  await page.getByRole("option", { name: option }).click();
}

/** The sample files the tester guides hand out (docs/guides/files), shared with these tests. */
export const SAMPLES = path.join(__dirname, "../docs/guides/files");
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

/** Picks an action from the BOQ page's Excel menu: its imports, the export and the import log. */
export async function boqExcel(page: Page, item: "Import BOQ items" | "Import allocations" | "Export Excel" | "Import log") {
  await page.getByRole("button", { name: "Excel", exact: true }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

export async function importBoq(page: Page, file: string) {
  await page.getByRole("link", { name: "BOQ", exact: true }).click();
  await page.getByRole("button", { name: "Import Excel" }).first().click();
  await page.locator('input[type="file"]').setInputFiles(path.join(SAMPLES, file));
  await page.getByRole("button", { name: "Check rows" }).click();
  await page.getByRole("button", { name: /^Import \d+ rows?$/ }).click();
  await expect(page.getByText(/^Imported: \d+ new/)).toBeVisible();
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

/** Main site > Block A > Tower 1 > Floor 1..5, the tree the sample building schedule expects. */
export async function buildingTower(page: Page) {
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
  await row("Floor 1").hover();
  await row("Floor 1").getByRole("button", { name: "Duplicate" }).click();
  await page.getByLabel("Number of copies").fill("4");
  await page.getByRole("button", { name: "Create copies" }).click();
  await expect(page.getByText("Floor 5", { exact: true })).toBeVisible();
}

export async function importScheduleAndFreeze(page: Page, file: string, count: number) {
  await page.getByRole("link", { name: "Schedule" }).click();
  await expect(page.getByText("No schedule yet")).toBeVisible();
  // The generic import wizard (backlog F1c): upload, columns matched by their headers, check, confirm.
  await page.getByRole("button", { name: "Import schedule" }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Drop your schedule file here")).toBeVisible();
  await dialog.locator('input[type="file"]').setInputFiles(path.join(SAMPLES, file));
  // On a machine under heavy load, reading the file took longer than the usual 15 s wait.
  await expect(dialog.getByText("First rows of the file")).toBeVisible({ timeout: 45_000 });
  await dialog.getByRole("button", { name: "Check rows" }).click();
  await expect(tileValue(page, "New activities")).toHaveText(String(count));
  await expect(tileValue(page, "Errors")).toHaveText("0");
  await dialog.getByRole("button", { name: `Import ${count} rows` }).click();
  await expect(page.getByText(new RegExp(`Imported: ${count} new, 0 updated`))).toBeVisible();

  await page.getByRole("button", { name: "Freeze baseline" }).click();
  await expect(page.getByLabel("Name")).toHaveValue("Contract baseline");
  await page.getByRole("dialog").getByRole("button", { name: "Freeze" }).click();
  await expect(page.getByText(/Contract baseline frozen/)).toBeVisible();
  await expect(page.getByText("Contract baseline: value of linked work spread over planned dates, by month")).toBeVisible();
  await expect(page.locator("canvas").first()).toBeVisible();
}


/** Splits a new road's Package 1 into 2.5 km stretches, the tree the sample road schedule expects. */
export async function roadStretches(page: Page) {
  const pkg = page.getByRole("group", { name: "Package 1", exact: true });
  await pkg.hover();
  await pkg.getByRole("button", { name: "Split by length" }).click();
  await page.getByLabel(/Length of each/).fill("2.5");
  await page.getByRole("button", { name: "Split", exact: true }).click();
  await expect(page.getByText("7+500 to 10+000", { exact: true }).first()).toBeVisible();
}

/** Clicks a period report button and returns the text of the PDF it downloads. */
export async function reportText(page: Page, button: string): Promise<string> {
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: button }).click()]);
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  const bytes = await readFile(await download.path());
  const { extractText, getDocumentProxy } = await import("unpdf");
  return (await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: true })).text;
}

/** Types a share of what is left to report on an item of the open progress form: by default, all of it. */
export async function fillProgress(page: Page, itemCode: string, share = 1) {
  const input = page.getByLabel(`Quantity done for ${itemCode}`, { exact: true });
  const item = page.getByRole("listitem").filter({ has: input });
  const left = Number((await item.getByText(/left to report$/).innerText()).replace(/,|left to report/g, ""));
  await input.fill(String(Math.round(left * share * 10000) / 10000));
}
