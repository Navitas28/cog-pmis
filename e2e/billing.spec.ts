import { type Browser, expect, test } from "@playwright/test";
import { login, pick, tileValue, watchConsole } from "./helpers";

/**
 * Backlog C3: measurement book and running bills (ADR 0013) on the seeded building project. The seed leaves the last
 * bill sent to the customer and waiting for certification, and the bill before it certified short on one line.
 * site@navkar.demo measures, pm@navkar.demo checks measurements and keeps bills, qs@navkar.demo approves bills.
 * Serial: later tests build on the certification of the first.
 */
test.describe.configure({ mode: "serial" });

async function as(browser: Browser, email: string) {
  const page = await browser.newPage();
  const noErrors = watchConsole(page);
  await login(page, email);
  await pick(page, "Switch project", "Whitefield Residences");
  return { page, noErrors };
}

const qty = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: 3 });
/** The line certified short in the first test, claimed again on the next bill. */
let shortLine = "";
let certified = 0;
let claimed = 0;

test("records a measurement by quantity, up to what is reported; it counts once someone else approves it", async ({ browser }, info) => {
  const site = await as(browser, "site@navkar.demo");
  await site.page.getByRole("link", { name: "Measurement book", exact: true }).click();
  await expect(site.page.getByRole("heading", { name: "Measurement book", exact: true })).toBeVisible();
  await site.page.getByRole("button", { name: "Record measurement" }).click();
  const dialog = site.page.getByRole("dialog");
  // Any place but the slab of the last test, which needs it certified above measured as the seed leaves it; the list
  // has no fixed order, so the first place is not always the same.
  const where = dialog.getByLabel("Where");
  // The places load after the form opens.
  await expect(where.locator("option").nth(1)).toBeAttached();
  for (const [i, t] of (await where.locator("option").allTextContents()).entries()) {
    if (i === 0 || t.includes("slabs and beams")) continue;
    await where.selectOption({ index: i });
    // A place with room: the seed has measured everything reported at some of them.
    const room = /up to ([\d,.]+)/.exec(await dialog.getByText("is reported here").innerText());
    if (room && Number(room[1]!.replace(/,/g, "")) >= 3) break;
  }
  // No dimensions: a row is a description and a quantity.
  await expect(dialog.getByLabel("Row 1 length")).toHaveCount(0);
  await dialog.getByLabel("Row 1 description").fill("Two panels");
  await dialog.getByLabel("Row 1 quantity").fill("99999999");
  await expect(dialog.getByRole("alert")).toContainText("is reported here");
  await expect(dialog.getByRole("button", { name: "Save draft" })).toBeDisabled();
  await dialog.getByLabel("Row 1 quantity").fill("3.5");
  await dialog.getByRole("button", { name: "Add a row" }).click();
  await dialog.getByLabel("Row 2 description").fill("Opening");
  await dialog.getByLabel("Row 2 quantity").fill("-1.25");
  await expect(dialog.getByLabel("Total quantity")).toContainText("2.25");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await site.page.screenshot({ path: info.outputPath("measurement-modal.png") });
  await dialog.getByRole("button", { name: "Save draft" }).click();

  await expect(site.page.getByRole("heading", { name: /^Measurement M-\d+$/ })).toBeVisible();
  await expect(tileValue(site.page, "Quantity")).toContainText("2.25");
  await site.page.getByRole("button", { name: "Submit for checking" }).click();
  await expect(site.page.getByRole("status").filter({ hasText: "Waiting for a check" })).toBeVisible();
  // The person who measured cannot approve it.
  await site.page.getByRole("link", { name: "Open approval" }).click();
  await expect(site.page.getByRole("button", { name: "Approve" })).toHaveCount(0);
  const url = site.page.url();
  site.noErrors();
  await site.page.close();

  const pm = await as(browser, "pm@navkar.demo");
  await pm.page.goto(url);
  await pm.page.getByRole("button", { name: "Approve" }).click();
  await expect(pm.page.getByText("Approved by Vikram Shetty", { exact: false })).toBeVisible();
  await pm.page.getByRole("link", { name: "Open measurement" }).click();
  await expect(tileValue(pm.page, "Status")).toHaveText("Approved");
  await pm.page.screenshot({ path: info.outputPath("measurement.png"), fullPage: true });
  pm.noErrors();
  await pm.page.close();
});

test("measures a quantity the site reported, from the ready to measure list", async ({ browser }, info) => {
  const site = await as(browser, "site@navkar.demo");
  // The building reports by stage, which is never listed; the road reports quantities.
  await pick(site.page, "Switch project", "SH-17 Widening, km 0 to 24");
  await site.page.getByRole("link", { name: "Measurement book", exact: true }).click();
  const list = site.page.getByRole("table", { name: "Ready to measure" });
  const measure = list.getByRole("button", { name: /^Measure / }).first();
  const name = (await measure.getAttribute("aria-label"))!;
  await site.page.screenshot({ path: info.outputPath("ready-to-measure.png"), fullPage: true });
  await measure.click();
  const dialog = site.page.getByRole("dialog");
  // The place and the reported quantity are filled in, and the quantity can be corrected.
  await expect(dialog.getByLabel("Where")).not.toHaveValue("");
  await expect(dialog.getByText("is reported here", { exact: false })).toBeVisible();
  const quantity = dialog.getByLabel("Row 1 quantity");
  const filled = Number(await quantity.inputValue());
  expect(filled).toBeGreaterThan(0);
  await site.page.screenshot({ path: info.outputPath("ready-to-measure-form.png") });
  await dialog.getByRole("button", { name: "Save draft" }).click();
  await expect(site.page.getByRole("heading", { name: /^Measurement M-\d+$/ })).toBeVisible();
  await expect(tileValue(site.page, "Quantity")).toContainText(filled.toLocaleString("en-IN", { maximumFractionDigits: 4 }));
  // In the book now, so it is not offered again. Deleting the draft gives it back and leaves the data as it was.
  await site.page.getByRole("link", { name: "Measurement book", exact: true }).click();
  await expect(site.page.getByRole("heading", { name: "Measurement book", exact: true })).toBeVisible();
  await expect(site.page.getByRole("button", { name, exact: true })).toHaveCount(0);
  await site.page.getByRole("link", { name: /^M-\d+$/ }).first().click();
  await site.page.getByRole("button", { name: "Delete draft" }).click();
  await expect(site.page.getByRole("button", { name, exact: true })).toBeVisible();
  site.noErrors();
  await site.page.close();
});

test("records the customer's certification of the last bill, less than claimed on one line with a reason", async ({ browser }, info) => {
  const pm = await as(browser, "pm@navkar.demo");
  await pm.page.getByRole("link", { name: "Running bills", exact: true }).click();
  await expect(pm.page.getByRole("heading", { name: "Running bills", exact: true })).toBeVisible();
  await pm.page.screenshot({ path: info.outputPath("bills.png"), fullPage: true });
  // The next bill waits until the last one is certified.
  await expect(pm.page.getByRole("button", { name: "New bill" })).toBeDisabled();
  await pm.page.getByRole("row", { name: /Waiting for certification/ }).getByRole("link").click();
  await expect(tileValue(pm.page, "Status")).toHaveText("Sent");

  await pm.page.getByRole("button", { name: "Record certification" }).click();
  const input = pm.page.getByRole("textbox", { name: /^Certified \d/ }).first();
  shortLine = ((await input.getAttribute("aria-label")) ?? "").replace(/^Certified /, "");
  claimed = Number(await input.inputValue());
  certified = Math.floor(claimed * 0.8 * 1000) / 1000;
  await input.fill(String(certified));
  await expect(pm.page.getByText(`${shortLine}: choose why less was certified`)).toBeVisible();
  await expect(pm.page.getByRole("button", { name: "Save certification" })).toBeDisabled();
  await pm.page.getByLabel(`Reason ${shortLine}`).selectOption({ label: "Other" });
  await expect(pm.page.getByText(`${shortLine}: "Other" needs a comment`)).toBeVisible();
  await pm.page.getByLabel(`Reason ${shortLine}`).selectOption({ label: "Not jointly measured" });
  await pm.page.getByLabel("Certificate reference").fill("Engineer's certificate 8");
  await pm.page.screenshot({ path: info.outputPath("certifying.png"), fullPage: true });
  await pm.page.getByRole("button", { name: "Save certification" }).click();

  await expect(tileValue(pm.page, "Status")).toHaveText("Certified");
  const row = pm.page.getByRole("row", { name: shortLine, exact: true });
  await expect(row.getByText("Not jointly measured")).toBeVisible();
  await expect(row.getByText(qty(Math.round((claimed - certified) * 1000) / 1000), { exact: true })).toBeVisible();
  await pm.page.screenshot({ path: info.outputPath("bill-certified.png"), fullPage: true });
  pm.noErrors();
  await pm.page.close();
});

test("a payment against the certified bill lowers what is due, and its invoice takes the rest with tax", async ({ browser }, info) => {
  const pm = await as(browser, "pm@navkar.demo");
  await pm.page.getByRole("link", { name: "Running bills", exact: true }).click();
  const dueBefore = await tileValue(pm.page, "Due from the customer").textContent();
  const receivedBefore = await tileValue(pm.page, "Received").textContent();
  await pm.page.getByRole("row", { name: /Certified/ }).first().getByRole("link").click();
  await pm.page.getByRole("button", { name: "Record payment" }).click();
  const dialog = pm.page.getByRole("dialog");
  await dialog.getByLabel("Amount received").fill("1000000");
  await dialog.getByLabel("Reference").fill("UTR 778899");
  await dialog.getByRole("button", { name: "Record payment" }).click();
  await expect(pm.page.getByText("UTR 778899")).toBeVisible();
  await pm.page.getByRole("link", { name: "Running bills", exact: true }).click();
  await expect(tileValue(pm.page, "Due from the customer")).not.toHaveText(dueBefore!);
  await expect(tileValue(pm.page, "Received")).not.toHaveText(receivedBefore!);
  await expect(pm.page.getByRole("row", { name: /UTR 778899/ })).toBeVisible();

  // The invoice is raised on the same bill page; what was already received counts, so only the rest is asked for.
  await pm.page.getByRole("row", { name: /Certified/ }).first().getByRole("link").click();
  await pm.page.getByRole("button", { name: "Raise invoice" }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await pm.page.getByRole("button", { name: "Issue invoice" }).click();
  await expect(tileValue(pm.page, "Status")).toHaveText("Invoiced");
  const invoiced = pm.page.url();
  // The list does not call the bill paid while the tax is due.
  await pm.page.getByRole("link", { name: "Running bills", exact: true }).click();
  await expect(pm.page.getByRole("row", { name: /Certified/ }).first()).not.toContainText("Paid");
  await pm.page.goto(invoiced);
  await expect(pm.page.getByText(/received of .* payable including tax/)).toBeVisible();
  await pm.page.screenshot({ path: info.outputPath("bill-invoiced.png"), fullPage: true });
  await pm.page.getByRole("button", { name: "Record payment" }).click();
  await dialog.getByLabel("Reference").fill("UTR 990011");
  await dialog.getByRole("button", { name: "Record payment" }).click();
  await expect(tileValue(pm.page, "Status")).toHaveText("Paid");
  await expect(pm.page.getByText("Received in full").first()).toBeVisible();
  await expect(pm.page.getByRole("link", { name: "Client billing" })).toHaveCount(0);

  // A wrong payment is reversed with a reason: both its parts, bill and tax, and the money is due again.
  await pm.page.getByRole("listitem").filter({ hasText: "UTR 990011" }).first().getByRole("button", { name: "Reverse" }).click();
  await dialog.getByLabel("Reason").fill("Entered against the wrong bill");
  await dialog.getByRole("button", { name: "Reverse payment" }).click();
  await expect(tileValue(pm.page, "Status")).toHaveText("Invoiced");
  await expect(pm.page.getByText("Reversal: Entered against the wrong bill").first()).toBeVisible();
  await pm.page.screenshot({ path: info.outputPath("payment-reversed.png"), fullPage: true });
  await pm.page.screenshot({ path: info.outputPath("bill-paid.png"), fullPage: true });
  pm.noErrors();
  await pm.page.close();
});

test("the next bill claims the uncertified quantity again and goes through approval", async ({ browser }, info) => {
  const pm = await as(browser, "pm@navkar.demo");
  await pm.page.getByRole("link", { name: "Running bills", exact: true }).click();
  await pm.page.getByRole("button", { name: "New bill" }).click();
  await pm.page.getByRole("dialog").getByRole("button", { name: "Make the bill" }).click();
  await expect(tileValue(pm.page, "Status")).toHaveText("Draft");
  const row = pm.page.getByRole("row", { name: shortLine, exact: true });
  // Up to previous is what was certified; the claim includes the quantity the customer did not certify.
  await expect(row.locator("td").nth(3)).toHaveText(qty(certified));
  expect(Number(await pm.page.getByLabel(`Claimed ${shortLine}`).inputValue())).toBeGreaterThanOrEqual(claimed);
  await pm.page.screenshot({ path: info.outputPath("bill-draft.png"), fullPage: true });
  await pm.page.getByRole("button", { name: "Submit for approval" }).click();
  await expect(pm.page.getByRole("status").filter({ hasText: "Waiting for approval" })).toBeVisible();
  const url = pm.page.url();
  pm.noErrors();
  await pm.page.close();

  const qs = await as(browser, "qs@navkar.demo");
  await qs.page.goto(url);
  await qs.page.getByRole("link", { name: "Open approval" }).click();
  await qs.page.getByRole("button", { name: "Approve" }).click();
  await expect(qs.page.getByText("Approved by Meera Iyer", { exact: false })).toBeVisible();
  await qs.page.goto(url);
  await expect(tileValue(qs.page, "Status")).toHaveText("Sent");
  qs.noErrors();
  await qs.page.close();
});

test("item position lines up measured, claimed and certified, and flags certified beyond measured", async ({ browser }, info) => {
  const pm = await as(browser, "pm@navkar.demo");
  await pm.page.getByRole("link", { name: "Item position", exact: true }).click();
  // The seed re-measured a finished slab (Tower 1, Floor 1) after it was certified, taking a little off.
  await pm.page.getByLabel("Search").fill("slabs and beams");
  const item = pm.page.locator(".ag-row", { hasText: "slabs and beams" }).first();
  await expect(item.locator('[col-id="certified"]')).toContainText("Above measured");
  await pm.page.getByRole("tab", { name: "By location" }).click();
  await pm.page.getByLabel("Search").fill("Tower 1 · Floor 1 2.4");
  const row = pm.page.getByRole("row", { name: /^Tower 1 · Floor 1 2\.4/ });
  await expect(row.getByRole("gridcell", { name: /Above measured/ })).toBeVisible();
  // Columns: place, item, original, variations, current, allocated, planned, reported, AI, site vs AI, measured, claimed, certified.
  const cell = async (i: number) => Number(((await row.getByRole("gridcell").nth(i).textContent()) ?? "").replace(/[^\d.]/g, ""));
  expect(await cell(12)).toBeGreaterThan(await cell(10));
  await pm.page.waitForTimeout(500);
  await pm.page.screenshot({ path: info.outputPath("item-position-billing.png"), fullPage: true });
  pm.noErrors();
  await pm.page.close();
});
