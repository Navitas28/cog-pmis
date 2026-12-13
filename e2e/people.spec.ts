import { type Browser, expect, type Page, test } from "@playwright/test";
import { login, oneAtATime, watchConsole } from "./helpers";

/**
 * People management (shortcut 68): an admin adds a person in the company settings, puts them on a project, and
 * deactivates them. The person signs in with a code sent to their phone, which a demo tenant shows on screen.
 * The person is a site engineer on the road project only, so they get no approval tasks other specs wait for,
 * and they end deactivated.
 */

const PHONE = "+919000000077";

async function signInByPhone(browser: Browser): Promise<Page> {
  const page = await browser.newPage();
  await page.goto("/login");
  await oneAtATime(`login-${PHONE}`, async () => {
    await page.getByLabel("Mobile number").fill("90000 00077");
    await page.getByRole("button", { name: "Send code" }).click();
    await page.getByRole("button", { name: "Use code" }).click();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).not.toHaveURL(/\/login$/);
  });
  return page;
}

test("admin adds a site engineer on one project, who signs in by phone, then moves and deactivates them", async ({ page, browser }) => {
  const noErrors = watchConsole(page);
  await login(page, "admin@navkar.demo");
  await page.getByRole("link", { name: "Company settings" }).click();
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Users" }).click();

  await page.getByRole("button", { name: "Add user" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Add user" })).toBeVisible();
  await dialog.getByLabel("Name").fill("Suresh Patil");
  // A mistyped number is caught before saving.
  await dialog.getByLabel("Mobile number").fill("12345");
  await dialog.getByLabel("Email").click();
  await expect(dialog.getByText("This is not a mobile number in India. Pick the right country code.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Add user" })).toBeDisabled();
  await dialog.getByLabel("Mobile number").fill("90000 00077");
  await dialog.getByLabel("Email").fill("suresh@navkar.demo");
  await dialog.getByLabel("Role").selectOption({ label: "Site engineer" });
  await dialog.getByRole("checkbox", { name: /SH-17 Widening/ }).check();
  // The admin role sees every project, so it has nothing to tick.
  await dialog.getByLabel("Role").selectOption({ label: "Admin" });
  await expect(dialog.getByText("This role sees every project, so there is nothing to add them to.")).toBeVisible();
  await dialog.getByLabel("Role").selectOption({ label: "Site engineer" });
  await expect(dialog.getByRole("checkbox", { name: /SH-17 Widening/ })).toBeChecked();
  await page.screenshot({ path: "test-results/people-add.png", fullPage: true });
  await dialog.getByRole("button", { name: "Add user" }).click();
  await expect(page.getByText("Suresh Patil added. They sign in with a code sent to +91\u00a090000\u00a000077.")).toBeVisible();

  const row = page.getByRole("row", { name: "Suresh Patil" });
  await expect(row).toContainText("suresh@navkar.demo");
  await expect(row).toContainText("+91 90000 00077");
  await expect(page.getByLabel("Role of Suresh Patil")).toHaveValue("site_engineer");
  await expect(page.getByRole("button", { name: "Projects of Suresh Patil: 1" })).toBeVisible();
  await page.screenshot({ path: "test-results/people-list.png", fullPage: true });

  // The new person signs in with a code to their phone and sees only the road project.
  const suresh = await signInByPhone(browser);
  await expect(suresh.getByRole("heading", { name: "Portfolio", exact: true })).toBeVisible();
  await expect(suresh.getByText("SH-17 Widening, km 0 to 24").first()).toBeVisible();
  await expect(suresh.getByText("Whitefield Residences")).toHaveCount(0);

  // Put them on the building project too.
  await page.getByRole("button", { name: "Projects of Suresh Patil: 1" }).click();
  await expect(dialog.getByRole("heading", { name: "Projects of Suresh Patil" })).toBeVisible();
  await dialog.getByRole("checkbox", { name: /Whitefield Residences/ }).check();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Suresh Patil is on 2 projects")).toBeVisible();
  await suresh.reload();
  await expect(suresh.getByText("Whitefield Residences").first()).toBeVisible();

  // Deactivating signs them out on their next click.
  await row.getByRole("button", { name: "Deactivate Suresh Patil" }).click();
  await expect(dialog.getByRole("heading", { name: "Deactivate Suresh Patil?" })).toBeVisible();
  await dialog.getByRole("button", { name: "Deactivate" }).click();
  await expect(page.getByText("Suresh Patil can no longer sign in")).toBeVisible();
  await expect(row).toContainText("Inactive");
  await expect(row.getByRole("button", { name: "Reactivate Suresh Patil" })).toBeVisible();
  // Nobody deactivates themselves.
  await expect(page.getByRole("row", { name: "Anita Rao" }).getByRole("button", { name: /Deactivate/ })).toHaveCount(0);
  await suresh.reload();
  await expect(suresh).toHaveURL(/\/login/);

  noErrors();
  await suresh.close();
});

test("a person with a UAE number is added with its country code and signs in by picking it", async ({ page, browser }) => {
  const noErrors = watchConsole(page);
  await login(page, "admin@navkar.demo");
  await page.goto("/settings/users");
  await page.getByRole("button", { name: "Add user" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Omar Haddad");
  // The local number with its trunk 0, as people in the Emirates write it.
  await dialog.getByLabel("Mobile number").fill("050 000 0078");
  await dialog.getByLabel("Email").click();
  await expect(dialog.getByText("This is not a mobile number in India. Pick the right country code.")).toBeVisible();
  await dialog.getByLabel(/^Country code/).selectOption("AE");
  await expect(dialog.getByText(/This is not a mobile number/)).toHaveCount(0);
  await expect(dialog.getByText("+971", { exact: true })).toBeVisible();
  await dialog.getByLabel("Email").fill("omar@navkar.demo");
  await dialog.getByLabel("Role").selectOption({ label: "Site engineer" });
  await dialog.getByRole("checkbox", { name: /SH-17 Widening/ }).check();
  await page.screenshot({ path: "test-results/people-add-uae.png", fullPage: true });
  await dialog.getByRole("button", { name: "Add user" }).click();
  await expect(page.getByText("Omar Haddad added. They sign in with a code sent to +971\u00a050\u00a0000\u00a00078.")).toBeVisible();
  await expect(page.getByRole("row", { name: "Omar Haddad" })).toContainText("+971 50 000 0078");

  const omar = await browser.newPage();
  await omar.goto("/login");
  await oneAtATime("login-+971500000078", async () => {
    await omar.getByLabel(/^Country code/).selectOption("AE");
    await omar.getByLabel("Mobile number").fill("050 000 0078");
    await omar.screenshot({ path: "test-results/login-phone-uae.png" });
    await omar.getByRole("button", { name: "Send code" }).click();
    await expect(omar.getByText("We sent a 6-digit code to +971 50 000 0078")).toBeVisible();
    await omar.getByRole("button", { name: "Use code" }).click();
    await omar.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(omar.getByRole("heading", { name: "Portfolio", exact: true })).toBeVisible();
  });
  // The picked country is remembered on this device for the next sign-in.
  await omar.goto("/login");
  await expect(omar.getByLabel(/^Country code/)).toHaveValue("AE");

  noErrors();
  await omar.close();
});
