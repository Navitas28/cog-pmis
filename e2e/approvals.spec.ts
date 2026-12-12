import { type Browser, expect, type Page, test } from "@playwright/test";
import { login, pick, watchConsole } from "./helpers";

/**
 * Backlog C1: BOQ confirmation through the approval engine (ADR 0011), on the seeded building project. The seed leaves
 * its external development section in draft. qs@navkar.demo (a project manager) submits; pm@navkar.demo approves.
 * Serial: the second test needs the first one's outcome.
 */
test.describe.configure({ mode: "serial" });

async function as(browser: Browser, email: string) {
  const page = await browser.newPage();
  const noErrors = watchConsole(page);
  await login(page, email);
  return { page, noErrors };
}

async function openBoq(page: Page) {
  await pick(page, "Switch project", "Whitefield Residences");
  await page.getByRole("link", { name: "BOQ", exact: true }).click();
  await expect(page.getByRole("heading", { name: "BOQ", exact: true })).toBeVisible();
}

/** Status cell of an item; searches for its code first, because the grid only renders rows in view. */
function statusCell(page: Page, code: string) {
  return {
    async toHaveText(text: string) {
      await page.getByPlaceholder("Search code or description").fill(code);
      await expect(page.locator(".ag-row", { has: page.getByRole("gridcell", { name: code, exact: true }) }).first().locator('[col-id="status"]')).toHaveText(text);
      await page.getByPlaceholder("Search code or description").fill("");
    },
  };
}

test("submit the building BOQ; the approver sees it in My tasks, approves it, and the items become Confirmed", async ({ browser }) => {
  const qs = await as(browser, "qs@navkar.demo");
  await openBoq(qs.page);
  await statusCell(qs.page, "6.1").toHaveText("Draft");
  await qs.page.getByRole("button", { name: "Submit for approval" }).click();
  const dialog = qs.page.getByRole("dialog");
  await expect(dialog.getByText("Any project manager on the project")).toBeVisible();
  await dialog.getByLabel("Note for the approver").fill("External development as agreed with the customer");
  await dialog.getByRole("button", { name: "Submit" }).click();
  await expect(qs.page.getByRole("status").filter({ hasText: "Waiting for approval: Project manager" })).toBeVisible();
  await statusCell(qs.page, "6.1").toHaveText("Waiting for approval");
  await expect(qs.page.getByRole("button", { name: "Submit for approval" })).toHaveCount(0);

  // The submitter cannot approve their own submission.
  await qs.page.getByRole("status").getByRole("link", { name: "Open approval" }).click();
  await expect(qs.page.getByText("You submitted this request, so someone else must decide it.")).toBeVisible();
  await expect(qs.page.getByRole("button", { name: "Approve" })).toHaveCount(0);
  qs.noErrors();

  const pm = await as(browser, "pm@navkar.demo");
  const task = pm.page.getByRole("listitem", { name: "Approve: BOQ of Whitefield Residences, 2 items" });
  await expect(task).toBeVisible();
  await task.getByRole("link", { name: /^Review/ }).click();
  await expect(pm.page.getByRole("heading", { name: "Approval", exact: true })).toBeVisible();
  await expect(pm.page.getByText("External development as agreed with the customer")).toBeVisible();
  await pm.page.getByRole("button", { name: "Approve" }).click();
  await expect(pm.page.getByText("Approved by Vikram Shetty", { exact: false })).toBeVisible();

  await pm.page.getByRole("link", { name: "Open BOQ" }).click();
  await statusCell(pm.page, "6.1").toHaveText("Confirmed");
  await statusCell(pm.page, "6.2").toHaveText("Confirmed");
  await pm.page.getByRole("link", { name: "Portfolio", exact: true }).click();
  await expect(pm.page.getByRole("listitem", { name: "Approve: BOQ of Whitefield Residences, 2 items" })).toHaveCount(0);
  pm.noErrors();
  await qs.page.close();
  await pm.page.close();
});

test("a rejection with a comment returns the BOQ to Draft and the comment is in the history", async ({ browser }) => {
  const qs = await as(browser, "qs@navkar.demo");
  await openBoq(qs.page);
  await qs.page.getByRole("button", { name: "Add item" }).click();
  const add = qs.page.getByRole("dialog");
  await add.getByLabel("Description").fill("Landscaping and turfing");
  await add.getByLabel("Unit").fill("m2");
  await add.getByLabel("Quantity").fill("1800");
  await add.getByLabel("Rate").fill("450");
  await add.getByRole("button", { name: "Add" }).click();
  await expect(qs.page.getByRole("gridcell", { name: "Landscaping and turfing" })).toBeVisible();
  await qs.page.getByRole("button", { name: "Submit for approval" }).click();
  await qs.page.getByRole("dialog").getByRole("button", { name: "Submit" }).click();
  await expect(qs.page.getByRole("status").filter({ hasText: "Waiting for approval" })).toBeVisible();
  qs.noErrors();

  const pm = await as(browser, "pm@navkar.demo");
  await pm.page.getByRole("listitem", { name: "Approve: BOQ of Whitefield Residences, 1 item" }).getByRole("link", { name: /^Review/ }).click();
  const reject = pm.page.getByRole("button", { name: "Reject" });
  await expect(reject).toBeDisabled();
  await pm.page.getByLabel("Comment").fill("Turf area is wrong; check against drawing L-02");
  await reject.click();
  await expect(pm.page.getByText("Rejected by Vikram Shetty", { exact: false })).toBeVisible();
  pm.noErrors();

  await qs.page.reload();
  const banner = qs.page.getByRole("status").filter({ hasText: "Rejected by Vikram Shetty: back in draft" });
  await expect(banner).toBeVisible();
  await expect(banner.getByText("Turf area is wrong; check against drawing L-02")).toBeVisible();
  const history = qs.page.locator("section", { has: qs.page.getByRole("heading", { name: "Approval history" }) });
  await expect(history.getByText("Turf area is wrong; check against drawing L-02")).toBeVisible();
  await expect(history.getByText("Approved", { exact: true }).first()).toBeVisible();
  await expect(qs.page.getByRole("gridcell", { name: "Draft" }).first()).toBeVisible();
  qs.noErrors();
  await qs.page.close();
  await pm.page.close();
});

test("admin adds a director step above an amount, then goes back to the default", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page, "admin@navkar.demo");
  await page.getByRole("link", { name: "Company settings" }).click();
  await page.getByRole("link", { name: "Approvals", exact: true }).click();
  const card = page.locator("section", { has: page.getByRole("heading", { name: "BOQ", exact: true }) });
  await expect(card.getByText("Default", { exact: true })).toBeVisible();
  await card.getByRole("button", { name: "Add step" }).click();
  const step2 = card.getByRole("row", { name: "Step 2" });
  await step2.getByLabel("Step name").fill("Director");
  await step2.getByLabel("Approver").selectOption({ label: "Any admin" });
  await step2.getByLabel("From amount").fill("10000000");
  await card.getByRole("button", { name: "Save steps" }).click();
  await expect(page.getByText("BOQ approval steps saved")).toBeVisible();
  await expect(card.getByText("Set by your company")).toBeVisible();

  await card.getByRole("button", { name: "Use the default" }).click();
  await expect(page.getByText("BOQ approval steps back to the default")).toBeVisible();
  await expect(card.getByText("Default", { exact: true })).toBeVisible();
  await expect(card.getByRole("row", { name: "Step 2" })).toHaveCount(0);
  noErrors();
});
