import { expect, type Page, test } from "@playwright/test";
import { login, pick, watchConsole } from "./helpers";

/**
 * Backlog C5: cash forecast from payment terms and projected dates (ADR 0015) on the seeded road project, which has a
 * certified bill outstanding, a bill waiting for certification, approved measurements and work still to do.
 * Serial: the second test changes the contract's terms and puts them back.
 */
test.describe.configure({ mode: "serial" });

const BASES = ["Certified", "Billed", "Measured, not billed", "Planned"];

async function open(page: Page) {
  await login(page);
  await pick(page, "Switch project", "SH-17 Widening, km 0 to 24");
}
const forecastRows = (page: Page) => page.getByRole("table", { name: "Forecast lines" }).locator("tbody tr");
/** "12 Dec 2026" plus n days, as the page writes it. */
const plusDays = (shown: string, n: number) => {
  const d = new Date(`${shown} 00:00 UTC`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};

test("every forecast line shows its basis, on the cash flow card and on the forecast lines", async ({ page }, info) => {
  const noErrors = watchConsole(page);
  await open(page);
  const strip = page.getByLabel("Forecast by basis");
  await expect(strip).toContainText("Still expected from");
  for (const b of BASES) await expect(strip).toContainText(b);
  // Per period, the inflow forecast splits into what was received and each basis.
  for (const b of ["Received", ...BASES]) await expect(page.getByRole("row", { name: `Inflow forecast ${b}` })).toBeVisible();
  await strip.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("cash-flow-card.png") });
  await page.getByRole("table", { name: "Cash flow table" }).screenshot({ path: info.outputPath("cash-flow-table.png") });

  await strip.getByRole("link", { name: "Cash forecast lines" }).click();
  await expect(page.getByRole("heading", { name: "Cash forecast", exact: true })).toBeVisible();
  const rows = forecastRows(page);
  await expect(rows.first()).toBeVisible();
  const bases = await rows.locator("[data-basis]").allInnerTexts();
  expect(bases.length).toBe(await rows.count());
  for (const b of bases) expect(BASES).toContain(b.trim());
  for (const b of BASES) expect(bases.map((x) => x.trim())).toContain(b);
  await page.screenshot({ path: info.outputPath("cash-forecast.png"), fullPage: true });

  await pick(page, "Forecast basis", /^Billed$/);
  await expect(rows.locator("[data-basis]").first()).toHaveText("Billed");
  expect(new Set((await rows.locator("[data-basis]").allInnerTexts()).map((x) => x.trim()))).toEqual(new Set(["Billed"]));
  await page.getByRole("tab", { name: "Outflow" }).click();
  await expect(rows.first().locator("[data-basis]")).toHaveText("Planned");
  noErrors();
});

test("raising the contract's credit days moves bills not made yet by that many days; bills already made keep their dates", async ({ page }, info) => {
  const noErrors = watchConsole(page);
  await open(page);
  await page.getByRole("link", { name: "Cash forecast", exact: true }).click();
  const rows = forecastRows(page);
  await pick(page, "Forecast basis", /^Billed$/);
  const billRow = rows.filter({ hasText: /bill \d+/i }).first();
  const billTitle = (await billRow.locator("td").nth(2).locator("a").innerText()).trim();
  const billDue = (await billRow.locator("td").first().innerText()).trim();
  await pick(page, "Forecast basis", /^Planned$/);
  const work = rows.filter({ hasText: "Work in" }).first();
  // "4.1 GSB, Stretch 1" and "Work in Mar 2027": the terms after it change with the credit days.
  const [title, details] = (await work.locator("td").nth(2).innerText()).split("\n").map((s) => s.trim());
  const sub = details!.split(". ")[0];
  const workDate = (await work.locator("td").first().innerText()).trim();

  const setCreditDays = async (days: string) => {
    await page.getByRole("link", { name: "Running bills", exact: true }).click();
    await page.getByRole("button", { name: "Edit terms" }).click();
    await page.getByLabel("Credit days", { exact: true }).fill(days);
    await page.getByRole("button", { name: "Save terms" }).click();
    await expect(page.getByText(/Payment terms saved/)).toBeVisible();
    await page.getByRole("link", { name: "Cash forecast", exact: true }).click();
  };
  await setCreditDays("60");
  await pick(page, "Forecast basis", /^Planned$/);
  await expect(rows.filter({ hasText: title! }).filter({ hasText: sub! }).first().locator("td").first()).toHaveText(plusDays(workDate, 15));
  await page.screenshot({ path: info.outputPath("cash-forecast-credit-days.png"), fullPage: true });
  await pick(page, "Forecast basis", /^Billed$/);
  await expect(rows.filter({ hasText: billTitle }).first().locator("td").first()).toContainText(billDue);

  await setCreditDays("45");
  noErrors();
});
