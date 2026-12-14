import { existsSync } from "node:fs";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { floraBoq, towerBlockBoq } from "./boq-fixtures";
import { boqExcel, login, needsConverter, oneAtATime, tileValue, uniqueCode, watchConsole } from "./helpers";

/**
 * The customer journey of plan E1 (ADR 0026): a new project from the schedule file the customer already has, used
 * while it is still incomplete. The money pages say what is missing and refuse a bill; the fix links open the rows to
 * fix; the customer is set; the contract BOQ, numbered its own way, is paired with the draft BOQ items the schedule
 * made; quantities are placed at locations, which links the activities waiting for them; once nothing blocking is
 * left, a bill is allowed.
 *
 * The first test runs on the customer's MS Project file (docs/samples/project.mpp, kept out of git) through the
 * schedule converter; the second runs the same journey, shorter, on an MS Project XML that needs no converter.
 * Counts are read from the screen and compared between screens, so the test holds while the classifier improves.
 */

const MPP = path.join(__dirname, "../docs/samples/project.mpp");
const TOWER_BLOCK_XML = path.join(__dirname, "fixtures/tower-block-schedule.xml");
const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/project-import/${name}.png`, fullPage: true });

/** The banner of open data gaps on a page. */
const gapBanner = (page: Page) => page.getByRole("region", { name: "Missing data" });

/** The number a gap message starts with ("46 BOQ items have no rate"), read from the banner. */
async function gapCount(banner: Locator, message: RegExp): Promise<number> {
  const row = banner.getByRole("listitem").filter({ hasText: message });
  await expect(row).toHaveCount(1);
  const text = (await row.textContent()) ?? "";
  const n = Number(/(\d+)/.exec(text)?.[1]);
  expect(n, `count in "${text}"`).toBeGreaterThan(0);
  return n;
}

const NO_RATE = /BOQ items? (has|have) no rate/;
const NO_QUANTITY = /BOQ items? (has|have) no quantity/;
const NO_UNIT = /BOQ items? (has|have) no unit/;
const NO_CUSTOMER = /contracts? (has|have) no customer/;
const PENDING = /activit(y|ies) names? work that has no allocation yet/;

/** A row of the BOQ grid, by its code. */
const boqRow = (page: Page, code: string) => page.locator(".ag-row", { has: page.getByRole("gridcell", { name: code, exact: true }) }).first();

/** Uploads a schedule file in the "New project from a schedule file" wizard and creates the project with the suggested roles. */
async function createFromSchedule(page: Page, file: string, name: string, code: string, shots: string) {
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("button", { name: /^Building/ }).click();
  await page.getByRole("tab", { name: "Create from a schedule file" }).click();
  await page.getByLabel("Project name").fill(name);
  await page.getByLabel("Project code").fill(code);
  await page.getByLabel("Schedule file").setInputFiles(file);
  await page.getByRole("button", { name: "Upload and check" }).click();
  // An .mpp is converted in a background job first.
  await expect(page.getByRole("heading", { name: "Outline levels" })).toBeVisible({ timeout: 90_000 });
  await shot(page, `${shots}-roles`);
  const drafts = Number(await tileValue(page, "Draft BOQ items").textContent());
  expect(drafts).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Preview" }).last().click();
  await expect(page.getByRole("tree", { name: "Locations" })).toBeVisible();
  await shot(page, `${shots}-preview`);
  // Creating may add the file's calendar to the company's list, which other specs change too: one at a time.
  await oneAtATime("tenant-settings", async () => {
    await page.getByRole("button", { name: "Create project" }).click();
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible({ timeout: 90_000 });
  });
  await expect(page.getByRole("heading", { name: "Project setup" })).toBeVisible();
  return drafts;
}

/** The bills page refuses a new bill while blocking gaps are open, and says why on the button. */
async function expectNewBillRefused(page: Page, reason: RegExp) {
  const newBill = page.getByRole("button", { name: "New bill" });
  await expect(newBill).toBeDisabled();
  await expect(page.locator("span[title]", { has: newBill })).toHaveAttribute("title", reason);
}

/** Sets a new customer from the customer gap's fix link on the bills page. */
async function setCustomer(page: Page, customer: string) {
  await gapBanner(page).getByRole("link", { name: "Set the customer" }).click();
  await expect(page).toHaveURL(/\/settings\?section=customer/);
  const card = page.getByRole("group", { name: "Customer" });
  await expect(card.getByText("Not set")).toBeVisible();
  await card.getByRole("combobox", { name: "Customer" }).selectOption({ label: "+ Add new customer" });
  await card.getByLabel("New customer name").fill(customer);
  await card.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(`${customer} is now the customer`)).toBeVisible();
  await expect(card.getByText("Set", { exact: true })).toBeVisible();
}

/** Opens the BOQ import, uploads the file and checks its rows; returns the pairing panel. */
async function checkBoqFile(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  await page.getByRole("link", { name: "BOQ", exact: true }).click();
  await boqExcel(page, "Import BOQ items");
  const dialog = page.getByRole("dialog");
  await dialog.locator('input[type="file"]').setInputFiles(file);
  await dialog.getByRole("button", { name: "Check rows" }).click();
  const panel = dialog.getByRole("region", { name: "Pair rows with draft BOQ items" });
  await expect(panel).toBeVisible();
  return { dialog, panel };
}

/** Imports the checked rows and waits for the wizard to close. */
async function importRows(page: Page, dialog: Locator, result: RegExp) {
  await dialog.getByRole("button", { name: /^Import \d+ rows?$/ }).click();
  await expect(page.getByText(result)).toBeVisible({ timeout: 30_000 });
  await expect(dialog).toBeHidden();
}

/** Edits one cell of the BOQ grid as a person does: double click, type, Enter. */
async function editCell(page: Page, code: string, column: "unit" | "quantity" | "rate", value: string) {
  await boqRow(page, code).locator(`[col-id="${column}"]`).dblclick();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(value);
  await page.keyboard.press("Enter");
}

/** Opens the schedule page and returns its pending linked work count, read from the banner. */
async function pendingOnSchedule(page: Page) {
  await page.getByRole("link", { name: "Schedule", exact: true }).click();
  return gapCount(gapBanner(page), PENDING);
}

/**
 * Opens the schedule page and waits for its pending linked work count to be `n`. The banner first shows the count it
 * had cached, then the fresh one (the gaps refetch on the way in), as a person sees it.
 */
async function expectPendingOnSchedule(page: Page, n: number) {
  await page.getByRole("link", { name: "Schedule", exact: true }).click();
  await expect(gapBanner(page).getByRole("listitem").filter({ hasText: PENDING })).toHaveText(new RegExp(`^${n} activities name work`));
}

test("customer journey on project.mpp: a project from the schedule, its data gaps, the contract BOQ paired with the drafts, quantities placed, then a bill allowed", async ({ page }) => {
  needsConverter();
  test.skip(!existsSync(MPP), "docs/samples/project.mpp is not in this checkout (it is kept out of git); copy the customer's file there to run this test.");
  test.setTimeout(300_000);
  const consoleClean = watchConsole(page);
  const code = uniqueCode("FLR");
  const name = `Flora residency ${code}`;
  await login(page);

  // 1. The project from the customer's schedule file, landing on its home with the setup list.
  const drafts = await createFromSchedule(page, MPP, name, code, "mpp");
  expect(drafts).toBe(59);
  const setup = page.getByRole("region", { name: /^Project setup: / });
  await expect(setup.getByRole("listitem", { name: NO_RATE })).toBeVisible();
  await expect(setup.getByRole("listitem", { name: NO_CUSTOMER })).toBeVisible();
  await shot(page, "mpp-home");

  // 2. The money pages: the BOQ says what is missing, its total is partial and approval is refused.
  await page.getByRole("link", { name: "BOQ", exact: true }).click();
  const boqBanner = gapBanner(page);
  const leaves = await gapCount(boqBanner, NO_RATE);
  // Every draft leaf lacks all three: rate, quantity and unit.
  expect(await gapCount(boqBanner, NO_QUANTITY)).toBe(leaves);
  expect(await gapCount(boqBanner, NO_UNIT)).toBe(leaves);
  expect(leaves).toBeLessThan(drafts);
  await expect(page.getByText("partial", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Submit for approval" })).toBeDisabled();
  await shot(page, "mpp-boq-gaps");

  // The bills page refuses a new bill and names every blocking gap; so does the cash forecast's banner.
  await page.getByRole("link", { name: "Running bills", exact: true }).click();
  const billBanner = gapBanner(page);
  await expect(billBanner.getByRole("listitem")).toHaveText([NO_RATE, NO_QUANTITY, NO_UNIT, NO_CUSTOMER]);
  await expectNewBillRefused(page, /^To create a running bill, first fix these: .*no rate.*no customer/);
  await shot(page, "mpp-bills-gaps");
  await page.getByRole("link", { name: "Cash forecast", exact: true }).click();
  await expect(gapBanner(page).getByRole("listitem").filter({ hasText: NO_CUSTOMER })).toBeVisible();
  await expect(gapBanner(page).getByRole("listitem").filter({ hasText: NO_RATE })).toBeVisible();
  await shot(page, "mpp-cash-gaps");

  // 3. A fix link opens the BOQ with only the items the gap counts, each under its parents.
  await page.getByRole("link", { name: "BOQ", exact: true }).click();
  await boqBanner.getByRole("link", { name: "Add rates" }).click();
  await expect(page).toHaveURL(/\/boq\?missing=rate/);
  await expect(page.getByRole("status").filter({ hasText: NO_RATE })).toHaveText(`${leaves} BOQ items have no rate`);
  await expect(boqRow(page, "1.1.1.1")).toBeVisible();
  await shot(page, "mpp-boq-fix-filter");
  await page.getByRole("button", { name: "Remove filter" }).click();
  await expect(page).not.toHaveURL(/missing=/);

  // 4. The customer, from the bills page's fix link; the customer gap closes, the rest stay.
  await page.getByRole("link", { name: "Running bills", exact: true }).click();
  await setCustomer(page, `Mantri Developers ${code}`);
  await shot(page, "mpp-customer");
  await page.getByRole("link", { name: "Running bills", exact: true }).click();
  await expect(billBanner.getByRole("listitem")).toHaveText([NO_RATE, NO_QUANTITY, NO_UNIT]);
  await expectNewBillRefused(page, /no rate/);

  // 5. The contract BOQ, numbered its own way: rows pair with the drafts by name, ties are paired by hand.
  const { dialog, panel } = await checkBoqFile(page, await floraBoq());
  await expect(panel).toContainText("draft BOQ items have codes the file does not use");
  await expect(panel.getByText(/^\d+ proposed$/)).toBeVisible();
  await expect(panel.getByText(/^\d+ rows tie$/)).toBeVisible();
  await panel.getByRole("button", { name: "Review pairs" }).click();
  const pairs = panel.getByRole("table", { name: "Pairs" });
  // A proposed pair shows its score and why.
  await expect(pairs.getByRole("row", { name: "1.1.2.1" })).toContainText("Parents paired: EXV-2 with 1.1.2");
  await expect(pairs.getByRole("row", { name: "1.2.4" })).toContainText("Tie");
  await shot(page, "mpp-pairing");
  // Proposed pairs wait for a decision: the import is held, and importing without them says what it does.
  await expect(dialog.getByRole("button", { name: /^Import \d+ rows?$/ })).toBeDisabled();
  await expect(panel.getByRole("note", { name: "Pairs to decide" })).toContainText(/not confirmed yet.*become new BOQ items beside their drafts/);
  await expect(panel.getByRole("button", { name: "Import without pairing" })).toBeEnabled();
  // The schedule names two items "Columns & around columns - M40" and two "Beams - M20", and has a "Slabs" item beside
  // a "Slabs" group: the person knows which is which.
  for (const [draft, row] of [["1.2.4", "CON-4"], ["1.2.11", "CON-11"], ["1.2.12", "CON-12"], ["1.2.14", "CON-14"]] as const) {
    await pairs.getByLabel(`Row for ${draft}`, { exact: true }).selectOption(row);
  }
  await panel.getByRole("button", { name: /^Confirm \d+ pairs$/ }).click();
  await expect(page.getByText(/^\d+ pairs confirmed\. The rows above show what they change\.$/)).toBeVisible();
  // With the "Slabs" group paired, the ground floor slab row is proposed for the "Slabs" item; confirm it too.
  await expect(pairs.getByLabel("Row for 1.2.13", { exact: true })).toHaveValue("CON-13");
  await expect(panel.getByText("1 proposed", { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: /^Confirm \d+ pairs$/ }).click();
  await expect(panel.getByText("0 proposed", { exact: true })).toBeVisible();
  // One draft is left: the file has a single row for the two M40 column items.
  await expect(panel.getByText("1 not paired", { exact: true })).toBeVisible();
  await shot(page, "mpp-pairing-confirmed");
  // Paired rows update their drafts; "Carting away" and the ground floor slabs' new parent are new items.
  await importRows(page, dialog, /^Imported: \d+ new, \d+ updated/);

  // The paired drafts keep their codes and names and carry the contract's values; one item is left to price.
  await expect(boqRow(page, "1.1.1.1")).toContainText("upto 1.5 m depth");
  await expect(boqRow(page, "1.1.1.1")).toContainText("13,300");
  await expect(boqRow(page, "EXV-8")).toBeVisible();
  await expect(boqBanner.getByRole("listitem").filter({ hasText: NO_RATE })).toHaveText(/^1 BOQ item has no rate/);
  await shot(page, "mpp-boq-merged");

  // 6. The last draft priced in the grid, from the fix link: it leaves the filter once it has a rate.
  await boqBanner.getByRole("link", { name: "Add rates" }).click();
  await expect(page.getByRole("status").filter({ hasText: NO_RATE })).toHaveText("1 BOQ item has no rate");
  await expect(boqRow(page, "1.2.5")).toContainText("Columns & around columns - M40");
  await editCell(page, "1.2.5", "unit", "Cum");
  await expect(boqRow(page, "1.2.5").locator('[col-id="unit"]')).toHaveText("Cum");
  await editCell(page, "1.2.5", "quantity", "520");
  await expect(boqRow(page, "1.2.5").locator('[col-id="quantity"]')).toHaveText("520");
  await editCell(page, "1.2.5", "rate", "4310");
  await expect(page.getByText("Nothing left to fix here")).toBeVisible();
  await page.getByRole("button", { name: "Remove filter" }).click();
  await expect(boqBanner.getByRole("listitem").filter({ hasText: /no rate|no quantity|no unit/ })).toHaveCount(0);
  await expect(page.getByText("partial", { exact: true })).toHaveCount(0);
  await shot(page, "mpp-boq-priced");

  // 7. Quantities placed at the towers: the activities that named this item at those towers link to it (C6).
  const pendingBefore = await pendingOnSchedule(page);
  await page.getByRole("link", { name: "BOQ", exact: true }).click();
  await boqRow(page, "1.1.1.1").locator('[col-id="assigned"] button').click();
  await expect(page.getByText("Nothing assigned yet.")).toBeVisible();
  const under = page.getByLabel("Under");
  await under.selectOption((await under.locator("option", { hasText: name }).first().getAttribute("value"))!);
  await page.getByLabel("Spread over every").selectOption({ label: "Tower" });
  await page.getByRole("button", { name: /^Spread/ }).click();
  await expect(page.getByText("Spread over 5 towers")).toBeVisible();
  await expect(page.getByText("Fully assigned")).toBeVisible();
  await shot(page, "mpp-allocated");
  await page.getByRole("button", { name: "Close" }).click();
  const pendingAfter = pendingBefore - 5;
  await expectPendingOnSchedule(page, pendingAfter);
  await gapBanner(page).getByRole("link", { name: "Allocate the work" }).click();
  await expect(page).toHaveURL(/\/schedule\?linked=pending/);
  await expect(page.getByRole("status").filter({ hasText: PENDING })).toHaveText(new RegExp(`^${pendingAfter} activities`));
  // The segments count the rows the filter shows, like the chip and the banner.
  await expect(page.getByRole("tab", { name: `All ${pendingAfter}`, exact: true })).toBeVisible();
  await expect(page.getByRole("row").filter({ has: page.getByRole("button", { name: /^Details of / }) })).toHaveCount(pendingAfter);
  await shot(page, "mpp-schedule-pending");

  // 8. Nothing blocking is left: the bills page has no banner of blocking gaps and allows a new bill.
  await page.getByRole("link", { name: "Running bills", exact: true }).click();
  await expect(page.getByRole("button", { name: "New bill" })).toBeEnabled();
  await expect(gapBanner(page)).toHaveCount(0);
  await shot(page, "mpp-bills-allowed");
  consoleClean();
});

test("customer journey without the converter: a project from MS Project XML, the gaps fixed, then a bill allowed", async ({ page }) => {
  test.setTimeout(180_000);
  const consoleClean = watchConsole(page);
  const code = uniqueCode("TBJ");
  const name = `Tower block ${code}`;
  await login(page);

  await createFromSchedule(page, TOWER_BLOCK_XML, name, code, "xml");
  const setup = page.getByRole("region", { name: /^Project setup: / });
  await expect(setup.getByRole("listitem", { name: NO_RATE })).toBeVisible();
  // The widget counts what is left by colour, says what the red items stop, and lists the passed checks so the total adds up.
  const checks = page.getByRole("list", { name: "Setup checks" });
  await expect(checks.getByRole("listitem")).toHaveText(["4 to fix before BOQ approval, running bills, progress updates and a new baseline", "2 warnings", "2 checks passed"]);
  // Whether the baseline carries the planned value does not apply while nothing carries value: neither passed nor counted.
  await expect(page.getByText("2 of 8 checks passed", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Project setup: passed" }).getByRole("listitem")).toHaveText([
    "The project has a baseline",
    "The working calendar has holidays",
  ]);
  // The header pill counts the blocking gaps as the portfolio does, and takes you to the setup widget.
  const pill = page.getByRole("button", { name: "Setup incomplete" });
  await expect(pill).toHaveAttribute("title", "4 to fix: see project setup");
  await pill.click();
  await expect(page.getByRole("heading", { name: "Project setup" })).toBeInViewport();

  // On the portfolio the baseline plans dates only, so the status names the first step to a value rather than saying there is no plan.
  await page.getByRole("link", { name: "Portfolio", exact: true }).click();
  const card = page.getByRole("link", { name, exact: true });
  await expect(card.getByText("No value yet", { exact: true })).toHaveAttribute("title", "Add rates and quantities to the BOQ items. See project setup.");
  await expect(card.getByText("Setup incomplete", { exact: true })).toHaveAttribute("title", "4 to fix: see project setup");
  await shot(page, "xml-portfolio-no-value");
  await card.click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();

  // The bills page refuses a new bill while rates and the customer are missing.
  await page.getByRole("link", { name: "Running bills", exact: true }).click();
  await expect(gapBanner(page).getByRole("listitem")).toHaveText([NO_RATE, NO_QUANTITY, NO_UNIT, NO_CUSTOMER]);
  await expectNewBillRefused(page, /^To create a running bill, first fix these: .*no rate.*no customer/);
  await shot(page, "xml-bills-gaps");

  // The fix link shows the draft leaves with no rate.
  await page.getByRole("link", { name: "BOQ", exact: true }).click();
  const leaves = await gapCount(gapBanner(page), NO_RATE);
  await gapBanner(page).getByRole("link", { name: "Add rates" }).click();
  await expect(page.getByRole("status").filter({ hasText: NO_RATE })).toHaveText(`${leaves} BOQ items have no rate`);
  await expect(boqRow(page, "1.1")).toContainText("Columns");
  // A draft with no quantity cannot be placed at locations yet: its "Assigned" cell says so and opens the quantity to fill.
  const assignFirst = boqRow(page, "1.1").locator('[col-id="assigned"]').getByRole("button", { name: "Add a quantity first" });
  await expect(assignFirst).toHaveAttribute("title", "Assigning to locations places part of the quantity. Add the quantity first.");
  await shot(page, "xml-assign-needs-quantity");
  await assignFirst.click();
  await expect(boqRow(page, "1.1").locator('[col-id="quantity"] input')).toBeFocused();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Remove filter" }).click();

  await page.getByRole("link", { name: "Running bills", exact: true }).click();
  await setCustomer(page, `Tower block owners ${code}`);

  // The contract BOQ: two rows pair by name, the plastering row is paired by hand.
  const { dialog, panel } = await checkBoqFile(page, await towerBlockBoq());
  await panel.getByRole("button", { name: "Review pairs" }).click();
  const pairs = panel.getByRole("table", { name: "Pairs" });
  await expect(pairs.getByLabel("Row for 1.1", { exact: true })).toHaveValue("CON-1");
  await expect(pairs.getByLabel("Row for 1.2", { exact: true })).toHaveValue("CON-2");
  await expect(pairs.getByLabel("Row for 2.1", { exact: true })).toHaveValue("");
  await pairs.getByLabel("Row for 2.1", { exact: true }).selectOption("FIN-1");
  await expect(pairs.getByRole("row", { name: "2.1" })).toContainText("Your choice");
  await shot(page, "xml-pairing");
  await panel.getByRole("button", { name: /^Confirm \d+ pairs$/ }).click();
  await expect(page.getByText(/^\d+ pairs confirmed\./)).toBeVisible();
  await expect(panel.getByText("0 not paired", { exact: true })).toBeVisible();
  // Nothing new to confirm: the panel says the pairs are confirmed instead of offering to confirm them again.
  await expect(panel.getByRole("status")).toHaveText("5 pairs confirmed");
  await expect(panel.getByRole("button", { name: /^Confirm/ })).toHaveCount(0);
  await importRows(page, dialog, /^Imported: 0 new, \d+ updated/);
  await expect(boqRow(page, "2.1")).toContainText("5,400");
  await expect(gapBanner(page).getByRole("listitem").filter({ hasText: /no rate|no quantity|no unit/ })).toHaveCount(0);

  // The columns' quantity placed at the ground floor links the ground floor columns activity.
  const pendingBefore = await pendingOnSchedule(page);
  await page.getByRole("link", { name: "BOQ", exact: true }).click();
  await boqRow(page, "1.1").locator('[col-id="assigned"] button').click();
  await page.getByRole("tab", { name: "One location" }).click();
  // The location picker, the drawer's only list of locations (its label holds the chosen name too).
  const location = page.locator("label", { hasText: /^Location/ }).locator("select");
  await location.selectOption((await location.locator("option", { hasText: "Ground floor" }).first().getAttribute("value"))!);
  await page.locator("label", { hasText: /^Quantity/ }).locator("input").fill("40");
  await page.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(page.getByText("80 m3 still to assign")).toBeVisible();
  await shot(page, "xml-allocated");
  await page.getByRole("button", { name: "Close" }).click();
  await expectPendingOnSchedule(page, pendingBefore - 1);

  await page.getByRole("link", { name: "Running bills", exact: true }).click();
  await expect(page.getByRole("button", { name: "New bill" })).toBeEnabled();
  await expect(gapBanner(page)).toHaveCount(0);
  await shot(page, "xml-bills-allowed");

  // Value is allocated now, but the baseline frozen at import has none: the schedule warns, and the status asks for a new baseline.
  await page.getByRole("link", { name: "Schedule", exact: true }).click();
  await expect(gapBanner(page).getByRole("listitem").filter({ hasText: "Baseline 1 has no value" }).getByRole("link", { name: "Save a baseline" })).toBeVisible();
  await page.getByRole("link", { name: "Portfolio", exact: true }).click();
  await expect(page.getByRole("link", { name, exact: true }).getByText("No value yet", { exact: true })).toHaveAttribute(
    "title",
    "Save a new baseline: Baseline 1 has no value. See project setup.",
  );
  await page.getByRole("link", { name, exact: true }).click();

  // Draft items, never submitted, can be deleted; one with quantity placed at a location cannot.
  await page.getByRole("link", { name: "BOQ", exact: true }).click();
  await boqRow(page, "1.1").getByRole("checkbox").check();
  const remove = page.getByRole("button", { name: "Delete", exact: true });
  await expect(remove).toBeDisabled();
  await expect(page.locator("span[title]", { has: remove })).toHaveAttribute("title", /^1\.1 has quantities assigned to locations/);
  await boqRow(page, "1.1").getByRole("checkbox").uncheck();
  await boqRow(page, "1.2").getByRole("checkbox").check();
  await remove.click();
  const confirm = page.getByRole("dialog", { name: "Delete 1 draft BOQ item?" });
  await expect(confirm).toContainText("keep the name and wait as pending linked work");
  await shot(page, "xml-delete-draft");
  await confirm.getByRole("button", { name: "Delete 1 BOQ item" }).click();
  await expect(page.getByText("1 draft BOQ item deleted")).toBeVisible();
  await expect(boqRow(page, "1.2")).toHaveCount(0);
  consoleClean();
});
