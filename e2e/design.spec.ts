import { type Browser, expect, test } from "@playwright/test";
import { login, pick, watchConsole } from "./helpers";

/**
 * Design files (domain model 16, ADR 0035) on the seeded building project: one project manager uploads a drawing and a
 * new version, another approves it, the design is frozen and then reopened.
 */
const pdf = (name: string) => ({ name, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n") });

async function as(browser: Browser, email: string) {
  const page = await browser.newPage();
  const noErrors = watchConsole(page);
  await login(page, email);
  await pick(page, "Switch project", "Whitefield Residences");
  await page.getByRole("link", { name: "Design", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Design", exact: true })).toBeVisible();
  return { page, noErrors };
}

test("a drawing is uploaded, versioned, approved by someone else, with the freeze held back by unapproved files", async ({ browser }) => {
  const name = `Plan ${Date.now()}`;
  const pm = await as(browser, "pm@navkar.demo");
  await expect(pm.page.getByRole("tab", { name: /Drawings/ })).toBeVisible();

  await pm.page.getByRole("button", { name: "Upload file" }).first().click();
  const form = pm.page.getByRole("dialog");
  await form.getByLabel("File", { exact: true }).setInputFiles(pdf("plan.pdf"));
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Type").fill("Drawing");
  await form.getByRole("button", { name: "Upload", exact: true }).click();

  await expect(pm.page.getByRole("heading", { name })).toBeVisible();
  await expect(pm.page.getByText("Draft", { exact: true }).first()).toBeVisible();
  await expect(pm.page.getByTitle(/plan\.pdf, version 1/)).toBeVisible();
  // The uploader cannot approve their own file.
  await expect(pm.page.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await expect(pm.page.getByRole("status").filter({ hasText: "Waiting for review" })).toBeVisible();

  await pm.page.getByRole("button", { name: "New version" }).click();
  const again = pm.page.getByRole("dialog");
  await again.getByLabel("File", { exact: true }).setInputFiles(pdf("plan-b.pdf"));
  await again.getByLabel("What changed").fill("Door moved");
  await again.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(pm.page.getByRole("list", { name: "Versions" }).getByRole("button")).toHaveCount(2);
  const path = new URL(pm.page.url()).pathname;
  pm.noErrors();
  await pm.page.close();

  const qs = await as(browser, "qs@navkar.demo");
  await qs.page.goto(path);
  await qs.page.getByRole("button", { name: "Reject" }).click();
  await expect(qs.page.getByRole("dialog").getByRole("button", { name: "Reject" })).toBeDisabled();
  await qs.page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await qs.page.getByRole("button", { name: "Approve" }).click();
  await qs.page.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
  await expect(qs.page.getByRole("list", { name: "History" })).toContainText("Approved");

  // The list shows the version and status, and the earlier version under its badge.
  await qs.page.getByRole("link", { name: "All design files" }).click();
  const row = qs.page.getByRole("row").filter({ hasText: name });
  await expect(row).toContainText("Approved");
  await row.getByRole("button", { name: /Version 2/ }).click();
  await expect(qs.page.getByText("Previous versions")).toBeVisible();

  // The seeded draft and reviewed files are not approved, so the design cannot be frozen yet (the API test covers a freeze).
  await expect(qs.page.getByRole("button", { name: "Freeze design" })).toBeDisabled();
  qs.noErrors();
  await qs.page.close();
});

test("a DXF drawing is drawn in the browser, with layers that can be switched off", async ({ browser }) => {
  const pm = await as(browser, "pm@navkar.demo");
  await pm.page.getByRole("link", { name: "Staircase detail", exact: true }).click();
  await expect(pm.page.getByRole("heading", { name: "Staircase detail" })).toBeVisible();
  const drawing = pm.page.getByRole("img", { name: /staircase-detail\.dxf/ });
  await expect(drawing.locator("canvas").first()).toBeVisible();
  await expect(pm.page.getByRole("button", { name: "Fit the drawing to the view" })).toBeVisible();
  await pm.page.getByRole("button", { name: /Layers \(4\)/ }).click();
  await pm.page.getByRole("list", { name: "Layers" }).getByLabel("STAIR").uncheck();
  await expect(pm.page.getByRole("alert")).toHaveCount(0);
  pm.noErrors();
  await pm.page.close();
});
