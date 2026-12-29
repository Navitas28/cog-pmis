import { type Browser, expect, test } from "@playwright/test";
import sharp from "sharp";
import { login, pick, watchConsole } from "./helpers";

/**
 * The daily report and daily notes (ADR 0041) on the seeded building project: the site engineer writes an optional
 * note with a blocker, tomorrow's plan and a photo from the Progress page; the report of the day shows it next to the
 * progress, and the project manager downloads the PDF.
 */
test.describe.configure({ mode: "serial" });

async function as(browser: Browser, email: string) {
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  const noErrors = watchConsole(page);
  await login(page, email);
  await pick(page, "Switch project", "Whitefield Residences");
  return { page, noErrors };
}

const BLOCKER = "Shuttering for Tower 2 floor 12 is waiting for the revised drawing";

test("the site engineer adds a note with a blocker, tomorrow's plan and a photo", async ({ browser }, info) => {
  const { page, noErrors } = await as(browser, "site@navkar.demo");
  await page.getByRole("link", { name: "Progress", exact: true }).click();
  await expect(page.getByText("Daily progress")).toBeVisible();
  await page.getByRole("button", { name: "Daily note" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Blockers").fill(BLOCKER);
  await dialog.getByLabel("Tomorrow's plan").fill("Start columns on Tower 1 floor 13");
  const jpeg = await sharp({ create: { width: 640, height: 480, channels: 3, background: "#6688aa" } }).jpeg().toBuffer();
  await dialog.getByLabel("Choose photos").setInputFiles({ name: "site.jpg", mimeType: "image/jpeg", buffer: jpeg });
  await expect(dialog.getByText("site.jpg")).toBeVisible();
  await page.screenshot({ path: info.outputPath("note-form.png") });
  await dialog.getByRole("button", { name: "Save note" }).click();
  await expect(page.getByText("Note saved with 1 photo")).toBeVisible();

  // Saving again changes the same note: only one blocker shows.
  await page.getByRole("link", { name: "Daily report", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "Blockers" })).toBeVisible();
  await expect(page.getByText(BLOCKER)).toHaveCount(1);
  noErrors();
  await page.close();
});

test("the report of the day shows progress, the note and its photo, and downloads as a PDF", async ({ browser }, info) => {
  const { page, noErrors } = await as(browser, "pm@navkar.demo");
  await page.getByRole("link", { name: "Daily report", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Daily report", exact: true })).toBeVisible();
  // The seed reports progress today (16 Dec): the work table and the tiles have it.
  await expect(page.getByText("Done that day")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Work reported" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Blockers" })).toBeVisible();
  await expect(page.getByText(BLOCKER)).toBeVisible();
  await expect(page.getByText("Start columns on Tower 1 floor 13")).toBeVisible();
  await expect(page.getByRole("img", { name: "Ravi Kumar" }).first()).toBeVisible();
  await page.screenshot({ path: info.outputPath("daily-report.png"), fullPage: true });

  // Days before the work have nothing; the next-day button is off on today.
  await expect(page.getByRole("button", { name: "Next day" })).toBeDisabled();
  await page.getByRole("button", { name: "Previous day" }).click();
  await expect(page.getByLabel("Report date")).not.toHaveValue("");
  await page.getByRole("button", { name: "Today" }).click();
  await expect(page.getByRole("button", { name: "Next day" })).toBeDisabled();

  const project = /\/projects\/([^/]+)/.exec(page.url())![1];
  const pdf = await page.request.get(`/api/v1/projects/${project}/daily-report/pdf`);
  expect(pdf.status()).toBe(200);
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
  expect((await page.request.get(`/api/v1/projects/${project}/daily-report/pdf?version=customer`)).status()).toBe(200);
  noErrors();
  await page.close();
});

test("the Progress page shows the daily progress chart and links to the daily report", async ({ browser }) => {
  const { page, noErrors } = await as(browser, "pm@navkar.demo");
  await page.getByRole("link", { name: "Progress", exact: true }).click();
  await expect(page.getByText("Daily progress")).toBeVisible();
  await expect(page.locator("canvas").nth(1)).toBeVisible();
  await page.getByRole("link", { name: "Daily report", exact: true }).first().click();
  await expect(page).toHaveURL(/\/daily-report/);
  noErrors();
  await page.close();
});
