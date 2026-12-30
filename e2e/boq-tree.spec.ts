import { expect, type Page, test } from "@playwright/test";
import { decimal } from "@pmis/shared";
import { buildLargeBoq, largeBoqRows } from "../apps/api/src/boq/large-boq";
import { boqExcel, login, newProject, pick, uniqueCode, watchConsole } from "./helpers";

/**
 * Backlog F2: the BOQ as a tree grid on a 10,000-row BOQ. Expand, collapse and scroll stay within a time budget,
 * search keeps the ancestors of what it finds, and parent totals stay the sum of their children after an inline edit.
 * The budgets leave room for a busy machine: on a quiet one each toggle takes well under 300 ms and a scroll frame 17 ms.
 * A CI runner has no GPU and shares its processor, so its frames have a limit of their own.
 */
test.describe.configure({ timeout: 240_000 });

const ROWS = largeBoqRows();
const BUDGET_MS = { toggleAll: 1_500, toggleOne: 750, frame: process.env.CI ? 300 : 150 };

const grid = (page: Page) => page.getByRole("grid").or(page.getByRole("treegrid")).first();
/** Rows the grid shows (it renders only those in view), read from its aria row count without the header row. */
const shownRows = async (page: Page) => Number(await grid(page).getAttribute("aria-rowcount")) - 1;
const expectShown = (page: Page, n: number) => expect(grid(page)).toHaveAttribute("aria-rowcount", String(n + 1));
const codeCell = (page: Page, code: string) => page.locator('[role="gridcell"][col-id="code"]').filter({ hasText: new RegExp(`^${code.replace(/\./g, "\\.")}$`) });

let ids = new Map<string, string>();
const idOf = (code: string) => ids.get(code)!;

/**
 * Clicks a button and measures, in the page, the time until the grid shows `n` rows and the browser has painted a
 * frame after that (Playwright's own polling is too coarse for a timing budget).
 */
async function timed(page: Page, button: string, n: number) {
  const ms = await page.getByRole("button", { name: button, exact: true }).evaluate(
    (el, rows) =>
      new Promise<number>((resolve) => {
        const grid = el.closest(".ag-root-wrapper")?.querySelector("[aria-rowcount]") ?? document.querySelector("[aria-rowcount]")!;
        const start = performance.now();
        (el as HTMLElement).click();
        const check = () => (grid.getAttribute("aria-rowcount") === String(rows + 1) ? requestAnimationFrame(() => resolve(performance.now() - start)) : requestAnimationFrame(check));
        check();
      }),
    n,
  );
  await expectShown(page, n);
  return Math.round(ms);
}

/** Leaf amount from the fixture, as the API computes it. */
const leafAmount = (code: string, quantity?: string) => {
  const r = ROWS.find((x) => x.code === code)!;
  return decimal.mul(quantity ?? String(r.quantity), String(r.rate));
};
const sumOf = (prefix: string, edits: Record<string, string> = {}) =>
  decimal.sum(ROWS.filter((r) => r.code.startsWith(`${prefix}.`) && r.quantity !== null).map((r) => leafAmount(r.code, edits[r.code])));
const money = (v: string) => `₹${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

test("a 10,000-row BOQ expands, collapses, scrolls and searches smoothly, with totals that add up", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page);
  await newProject(page, "Building", uniqueCode("TREE"), "Large BOQ tower");
  const projectId = /projects\/([0-9a-f-]{36})/.exec(page.url())![1]!;

  // The generated 10,000-row file, imported through the import wizard: the check and the import of more than 1,000
  // rows run as background jobs, which the wizard follows.
  await page.getByRole("link", { name: "BOQ", exact: true }).click();
  await boqExcel(page, "Import BOQ items");
  await page.locator('input[type="file"]').setInputFiles({ name: "large-boq.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: buildLargeBoq() });
  await expect(page.getByText("10,000 data rows.", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Check rows" }).click();
  await expect(page.getByText("No errors", { exact: true })).toBeVisible({ timeout: 120_000 });
  await page.getByRole("button", { name: "Import 10,000 rows" }).click();
  await expect(page.getByText("Imported: 10,000 new, 0 updated.")).toBeVisible({ timeout: 120_000 });
  const items = (await (await page.request.get(`/api/v1/projects/${projectId}/boq`)).json()) as { id: string; code: string }[];
  expect(items).toHaveLength(10_000);
  ids = new Map(items.map((i) => [i.code, i.id]));

  await expect(codeCell(page, "1.1.1")).toBeVisible();
  await expectShown(page, 10_000);

  // Collapse all, open one section and one group, expand all.
  const collapseAll = await timed(page, "Collapse all", 16);
  await expect(page.getByRole("button", { name: "Collapse all" })).toBeDisabled();
  const openSection = await timed(page, "Expand 3", 16 + 24);
  await expect(page.getByRole("button", { name: "Collapse 3", exact: true })).toHaveAttribute("aria-expanded", "true");
  const openGroup = await timed(page, "Expand 3.2", 16 + 24 + 25);
  await expect(codeCell(page, "3.2.1")).toBeVisible();
  const closeSection = await timed(page, "Collapse 3", 16);
  const expandAll = await timed(page, "Expand all", 10_000);
  console.log(`BOQ tree timings (ms): collapse all ${collapseAll}, open section ${openSection}, open group ${openGroup}, close section ${closeSection}, expand all ${expandAll}`);
  expect(collapseAll).toBeLessThan(BUDGET_MS.toggleAll);
  expect(expandAll).toBeLessThan(BUDGET_MS.toggleAll);
  expect(Math.max(openSection, openGroup, closeSection)).toBeLessThan(BUDGET_MS.toggleOne);

  // Scroll from top to bottom of all 10,000 rows with the mouse wheel, recording the time of every frame meanwhile.
  await page.evaluate(() => {
    const w = window as unknown as { frameTimes: number[]; recording: boolean };
    w.frameTimes = [];
    w.recording = true;
    let last = performance.now();
    const tick = (now: number) => {
      w.frameTimes.push(now - last);
      last = now;
      if (w.recording) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const box = (await codeCell(page, "1.1.1").boundingBox())!;
  await page.mouse.move(box.x + 400, box.y + 100);
  for (let i = 0; i < 150; i++) await page.mouse.wheel(0, 2_500);
  await expect(codeCell(page, "16.24.25")).toBeVisible();
  const frames = await page.evaluate(() => {
    const w = window as unknown as { frameTimes: number[]; recording: boolean };
    w.recording = false;
    return w.frameTimes.slice(1);
  });
  const sorted = [...frames].sort((a, b) => a - b);
  const p95 = sorted[Math.floor(sorted.length * 0.95)]!;
  console.log(`BOQ tree scroll: ${frames.length} frames, median ${sorted[Math.floor(sorted.length / 2)]!.toFixed(0)} ms, p95 ${p95.toFixed(0)} ms`);
  expect(frames.length).toBeGreaterThan(20);
  expect(p95).toBeLessThan(BUDGET_MS.frame);
  await expect(codeCell(page, "16.24.25")).toBeVisible();
  // Virtualised: only the rows in view are in the page.
  expect(await page.locator(".ag-center-cols-container .ag-row").count()).toBeLessThan(100);
  expect(await shownRows(page)).toBe(10_000);

  // Search keeps the ancestors of a match, and what is under a matching group.
  const search = page.getByPlaceholder("Search code or description");
  await search.fill("12.7.19");
  await expectShown(page, 3);
  for (const code of ["12", "12.7", "12.7.19"]) await expect(codeCell(page, code)).toBeVisible();
  await expect(page.getByText("1 of 10,000 match")).toBeVisible();
  await search.fill("Concrete work group 2.4");
  await expectShown(page, 2 + 25);
  await expect(page.locator("mark", { hasText: "Concrete work group 2.4" }).first()).toBeVisible();
  // Collapsing inside a search does not lose it, and a new search starts open again.
  await page.getByRole("button", { name: "Collapse 2.4", exact: true }).click();
  await expectShown(page, 2);
  await search.fill("work group 2.4");
  await expectShown(page, 2 + 25);
  await expect(page.getByRole("button", { name: "Collapse 2.4", exact: true })).toBeVisible();
  await search.fill("no such work");
  await expect(page.getByText("No BOQ items match this search")).toBeVisible();
  await expect(page.getByText("0 of 10,000 match")).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expectShown(page, 10_000);

  // Inline edit of a leaf quantity: the leaf, its group and its section add up at once and after the save.
  await search.fill("9.6.7");
  await expectShown(page, 3);
  const qty = page.locator(`.ag-row[row-id="${idOf("9.6.7")}"] [col-id="quantity"]`);
  await qty.dblclick();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("1234.5");
  await page.keyboard.press("Enter");
  const edits = { "9.6.7": "1234.5" };
  const amountOf = (code: string) => page.locator(`.ag-row[row-id="${idOf(code)}"] [col-id="amount"]`);
  await expect(amountOf("9.6.7")).toHaveText(money(leafAmount("9.6.7", "1234.5")));
  await expect(amountOf("9.6")).toHaveText(money(sumOf("9.6", edits)));
  await expect(amountOf("9")).toHaveText(money(sumOf("9", edits)));
  // The saved BOQ agrees: every parent is the sum of its children.
  await expect
    .poll(async () => {
      const saved = (await (await page.request.get(`/api/v1/projects/${projectId}/boq`)).json()) as { code: string; amount: string }[];
      return saved.find((r) => r.code === "9")!.amount;
    })
    .toBe(sumOf("9", edits));
  await page.reload();
  await search.fill("9.6.7");
  await expect(amountOf("9")).toHaveText(money(sumOf("9", edits)));
  noErrors();
});

test("the BOQ header keeps its title readable, with imports, export and the import log in one Excel menu", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page);
  await pick(page, "Switch project", "Whitefield Residences");
  await page.getByRole("complementary", { name: "Main navigation" }).getByRole("link", { name: "BOQ", exact: true }).click();
  const subtitle = page.getByText(/^BOQ items with sub-items\./);
  for (const width of [1440, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(subtitle).toBeVisible();
    // Not clamped: the whole sentence fits in the header.
    expect(await subtitle.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    await page.screenshot({ path: `test-results/boq-header-${width}.png` });
  }
  const excel = page.getByRole("button", { name: "Excel", exact: true });
  await excel.click();
  await expect(page.getByRole("menuitem")).toHaveText(["Import BOQ items", "Import allocations", "Export Excel", "Import log"]);
  await expect(page.getByRole("menuitem").first()).toBeFocused();
  await page.screenshot({ path: "test-results/boq-header-menu.png" });
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("menuitem", { name: "Import log" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(excel).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  noErrors();
});

test("on a 1366 px laptop screen the BOQ shows code, description, unit, quantity, rate and amount without scrolling", async ({ page }) => {
  const noErrors = watchConsole(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await login(page);
  await pick(page, "Switch project", "Whitefield Residences");
  await page.getByRole("complementary", { name: "Main navigation" }).getByRole("link", { name: "BOQ", exact: true }).click();
  const header = async (name: string) => (await page.getByRole("columnheader", { name, exact: true }).boundingBox())!;
  await expect(page.getByRole("columnheader", { name: "Amount" })).toBeVisible();
  // The scrolling columns lie between the pinned code column and the pinned comments column.
  const code = await header("Code");
  const comments = await header("Comments");
  for (const name of ["Description", "Unit", "Quantity", "Rate", "Amount"]) {
    const box = await header(name);
    expect(box.x, `${name} starts after the code column`).toBeGreaterThanOrEqual(code.x + code.width - 1);
    expect(box.x + box.width, `${name} ends before the comments column`).toBeLessThanOrEqual(comments.x + 1);
  }
  // Every amount is read in full, not cut to "₹11,...".
  const amounts = page.locator('[role="gridcell"][col-id="amount"]');
  await expect(amounts.first()).toBeVisible();
  for (const cell of await amounts.all()) expect(await cell.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: "test-results/boq-1366.png" });
  noErrors();
});

test("the import wizard opens with its whole title from the first frame", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page);
  await pick(page, "Switch project", "Whitefield Residences");
  await page.getByRole("complementary", { name: "Main navigation" }).getByRole("link", { name: "BOQ", exact: true }).click();
  // A slow answer for the file types the import reads: the dialog waits for it instead of opening half-written.
  let answer = () => {};
  const answered = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/api/v1/imports/formats/**", async (route) => {
    await answered;
    await route.continue();
  });
  await boqExcel(page, "Import BOQ items");
  await page.waitForTimeout(300);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  answer();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  // Read once, without retrying: the first frame of the dialog must already be complete.
  expect(await dialog.getByRole("heading").first().textContent()).toBe("Import BOQ items from Excel, PDF or photo");
  expect(await dialog.locator("p", { hasText: "Columns are matched" }).textContent()).toMatch(/^Excel, PDF or photo \(\.xlsx/);
  await expect(dialog.getByText("Drop your Excel, PDF or photo file here")).toBeVisible();
  noErrors();
});
