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

test("on a short screen the project navigation scrolls above the footer and keeps the screen open in view", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page);
  const sidebar = page.getByRole("complementary", { name: "Main navigation" });
  await page.getByRole("combobox", { name: "Switch project", exact: true }).click();
  await page.getByRole("option").first().click();
  await expect(page).toHaveURL(/\/projects\/[^/]+$/);
  const reviews = sidebar.getByRole("link", { name: "Period reviews" });
  const logout = sidebar.getByRole("button", { name: "Log out" });
  // The navigation ends above the footer at every common laptop height: nothing of it is drawn over the footer.
  for (const height of [768, 900, 1080]) {
    await page.setViewportSize({ width: 1440, height });
    const nav = (await sidebar.getByRole("navigation").boundingBox())!;
    const footer = (await sidebar.getByText("Log out").boundingBox())!;
    expect(nav.y + nav.height).toBeLessThan(footer.y);
    await expect(logout).toBeInViewport();
    // From a common laptop screen up, the whole navigation fits: its last item is not cut by the footer line.
    if (height >= 900) {
      const last = (await sidebar.getByRole("navigation").getByRole("link").last().boundingBox())!;
      expect(last.y + last.height).toBeLessThanOrEqual(nav.y + nav.height);
    }
  }
  // The screen open, here reached by its address, scrolls into view inside the navigation, clear of the footer line.
  await page.setViewportSize({ width: 1440, height: 768 });
  await page.goto(`${page.url().replace(/\/$/, "")}/periods`);
  await expect(reviews).toBeInViewport({ ratio: 1 });
  const nav = (await sidebar.getByRole("navigation").boundingBox())!;
  await expect.poll(async () => { const r = (await reviews.boundingBox())!; return r.y + r.height <= nav.y + nav.height; }).toBe(true);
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
