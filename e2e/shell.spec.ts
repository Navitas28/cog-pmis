import { expect, test } from "@playwright/test";
import { login, watchConsole } from "./helpers";

test("sidebar collapses to an icon rail, keeps navigation working and remembers the choice", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page);
  const sidebar = page.getByRole("complementary", { name: "Main navigation" });

  await page.getByRole("combobox", { name: "Switch project", exact: true }).click();
  await page.getByRole("option").first().click();
  await expect(page.getByRole("link", { name: "BOQ", exact: true })).toBeVisible();
  const wide = (await sidebar.boundingBox())!.width;

  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(page.getByRole("button", { name: "Expand sidebar", exact: true })).toBeVisible();
  await expect.poll(async () => (await sidebar.boundingBox())!.width).toBeLessThan(wide / 2);
  await expect(page.getByRole("combobox", { name: "Switch project" })).toHaveCount(0);
  await page.screenshot({ path: "test-results/sidebar-collapsed.png" });

  // Icon-only links keep their accessible names and still navigate.
  await page.getByRole("link", { name: "BOQ", exact: true }).click();
  await expect(page).toHaveURL(/\/boq$/);

  await page.reload();
  await expect(page.getByRole("button", { name: "Expand sidebar", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Expand sidebar", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Switch project" })).toBeVisible();
  await expect.poll(async () => (await sidebar.boundingBox())!.width).toBe(wide);
  noErrors();
});

test("interactive controls show a pointer cursor", async ({ page }) => {
  await login(page);
  const cursor = (name: string) =>
    page.getByRole("button", { name, exact: true }).evaluate((el) => getComputedStyle(el).cursor);
  expect(await cursor("Collapse sidebar")).toBe("pointer");
  expect(await cursor("Log out")).toBe("pointer");
  expect(await page.getByRole("combobox", { name: "Switch project" }).evaluate((el) => getComputedStyle(el).cursor)).toBe("pointer");
});
