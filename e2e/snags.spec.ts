import { type Browser, expect, type Page, test } from "@playwright/test";
import sharp from "sharp";
import { login, pick, watchConsole } from "./helpers";

/**
 * Snags (domain model 15.1, ADR 0032) on the seeded building project: the site engineer raises one with a photo and
 * records the fix, the project manager checks and closes it, and the report downloads.
 */
const photo = async (name: string, colour: string) => ({
  name,
  mimeType: "image/jpeg",
  buffer: await sharp({ create: { width: 800, height: 600, channels: 3, background: colour } }).jpeg().toBuffer(),
});

async function as(browser: Browser, email: string) {
  const page = await browser.newPage();
  const noErrors = watchConsole(page);
  await login(page, email);
  await pick(page, "Switch project", "Whitefield Residences");
  return { page, noErrors };
}

const openSnags = async (page: Page) => {
  await page.getByRole("link", { name: "Snags", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Snags", exact: true })).toBeVisible();
};

test("a snag is raised, fixed with proof, checked by someone else and reported", async ({ browser }) => {
  const title = `Switch plate loose ${Date.now()}`;
  const site = await as(browser, "site@navkar.demo");
  await openSnags(site.page);
  await expect(site.page.getByRole("link", { name: "Cracked tile in the lobby" })).toBeVisible();

  await site.page.getByRole("button", { name: "Raise snag" }).click();
  const form = site.page.getByRole("dialog");
  await form.getByLabel("What is wrong").fill(title);
  await form.getByLabel("Location").selectOption({ index: 1 });
  await form.getByLabel("Exact spot").fill("Flat 101, hall");
  await form.getByLabel("Assignee").selectOption({ label: "Ravi Kumar" });
  await form.getByLabel("Add photos").setInputFiles(await photo("defect.jpg", "#b4533c"));
  await form.getByRole("button", { name: "Raise snag" }).click();

  await expect(site.page.getByRole("heading", { name: title })).toBeVisible();
  await expect(site.page.getByRole("img", { name: "defect.jpg" })).toBeVisible();

  await site.page.getByRole("button", { name: "Mark fixed" }).click();
  const fix = site.page.getByRole("dialog");
  await fix.getByLabel("Photo of the fix").setInputFiles(await photo("fixed.jpg", "#3c8a5a"));
  await fix.getByLabel("Remarks").fill("Screws tightened and plate levelled");
  await fix.getByRole("button", { name: "Submit" }).click();
  await expect(site.page.getByRole("status").filter({ hasText: "Waiting to be checked" })).toBeVisible();
  // Never the person who recorded the fix, and not the site engineer's role.
  await expect(site.page.getByRole("button", { name: "Close", exact: true })).toHaveCount(0);
  const path = new URL(site.page.url()).pathname;
  site.noErrors();
  await site.page.close();

  const pm = await as(browser, "pm@navkar.demo");
  await pm.page.goto(path);
  await pm.page.getByRole("button", { name: "Close", exact: true }).click();
  await pm.page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).last().click();
  await expect(pm.page.getByRole("list", { name: "History" })).toContainText("Checked and closed");

  await openSnags(pm.page);
  await expect(pm.page.getByRole("row").filter({ hasText: title })).toContainText("Closed");
  const download = pm.page.waitForEvent("download");
  await pm.page.getByRole("button", { name: "PDF report" }).click();
  expect((await download).suggestedFilename()).toMatch(/^Snags-WFR-01-.*\.pdf$/);
  pm.noErrors();
  await pm.page.close();
});
