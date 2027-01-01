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

test("project screens are grouped by stage of work, and the screen open shows as a fill, not an outline", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page);
  const sidebar = page.getByRole("complementary", { name: "Main navigation" });
  await page.getByRole("combobox", { name: "Switch project", exact: true }).click();
  await page.getByRole("option").first().click();
  await expect(page).toHaveURL(/\/projects\/[^/]+$/);
  const nav = sidebar.getByRole("navigation");

  const groups = nav.getByRole("group");
  await expect(groups).toHaveCount(4);
  const names = (group: string) => nav.getByRole("group", { name: group }).getByRole("link").allTextContents();
  expect(await names("Plan")).toEqual(["Locations", "3D view", "Design", "BOQ", "Variations", "Schedule"]);
  expect(await names("Execution")).toEqual(["Progress", "Daily report", "AI observations", "Measurement book", "Snags", "Statutory approvals"]);
  expect(await names("Commercial")).toEqual(["Running bills", "Client orders", "Item position", "Cash forecast"]);
  expect(await names("Procurement")).toEqual(["Order"]);
  // Overview above the groups, period reviews and project settings below them; company settings stays in the footer.
  const all = await nav.getByRole("link").allTextContents();
  expect(all.indexOf("Overview")).toBeLessThan(all.indexOf("Locations"));
  expect(all.slice(-2)).toEqual(["Period reviews", "Project settings"]);
  await expect(sidebar.getByRole("link", { name: "Company settings" })).toBeVisible();

  // A mouse click leaves no focus outline on the screen it opens.
  await nav.getByRole("link", { name: "Locations", exact: true }).click();
  await expect(page).toHaveURL(/\/locations$/);
  const active = nav.getByRole("link", { name: "Locations", exact: true });
  await expect(active).toBeFocused();
  const look = await active.evaluate((el) => {
    const s = getComputedStyle(el);
    return { outline: s.outlineStyle, shadow: s.boxShadow };
  });
  expect(look.outline).toBe("none");
  expect(look.shadow).toBe("none");
  await sidebar.screenshot({ path: test.info().outputPath("sidebar-groups.png") });
  noErrors();
});

test("a project navigation group closes from its header, stays closed, and opens again for a screen in it", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page);
  const nav = page.getByRole("complementary", { name: "Main navigation" }).getByRole("navigation");
  await page.getByRole("combobox", { name: "Switch project", exact: true }).click();
  await page.getByRole("option").first().click();
  await expect(page).toHaveURL(/\/projects\/[^/]+$/);
  const overview = page.url();

  const header = nav.getByRole("button", { name: "Commercial" });
  const bills = nav.getByRole("link", { name: "Running bills" });
  await expect(header).toHaveAttribute("aria-expanded", "true");
  await header.click();
  await expect(header).toHaveAttribute("aria-expanded", "false");
  await expect(bills).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Progress", exact: true })).toBeVisible();
  await nav.screenshot({ path: test.info().outputPath("sidebar-group-closed.png") });

  // Remembered across a reload.
  await page.reload();
  await expect(nav.getByRole("button", { name: "Commercial" })).toHaveAttribute("aria-expanded", "false");

  // The icon rail shows every screen whatever the groups.
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(bills).toBeVisible();
  await page.getByRole("button", { name: "Expand sidebar", exact: true }).click();
  await expect(bills).toHaveCount(0);

  // Reaching a screen of the closed group by its address opens the group.
  await page.goto(`${overview}/bills`);
  await expect(nav.getByRole("button", { name: "Commercial" })).toHaveAttribute("aria-expanded", "true");
  await expect(bills).toBeVisible();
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
    // The last item can always be scrolled to, whole and above the footer line; on a full HD screen it fits without scrolling.
    const lastLink = sidebar.getByRole("navigation").getByRole("link").last();
    if (height < 1080) await lastLink.scrollIntoViewIfNeeded();
    const last = (await lastLink.boundingBox())!;
    expect(last.y + last.height).toBeLessThanOrEqual(nav.y + nav.height);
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

test("on a phone the navigation is a menu over the page, and the page title keeps its room", async ({ page }) => {
  const noErrors = watchConsole(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  const sidebar = page.getByRole("complementary", { name: "Main navigation" });
  // Off screen and out of the tab order until opened; no icon rail on a phone.
  await expect(sidebar).not.toBeInViewport();
  await expect(page.getByRole("button", { name: "Collapse sidebar" })).toHaveCount(0);

  await page.getByRole("button", { name: "Open menu" }).click();
  await expect(sidebar).toBeInViewport({ ratio: 1 });
  await page.getByRole("combobox", { name: "Switch project", exact: true }).click();
  await page.getByRole("option").first().click();
  // Choosing a project goes to its Overview, which closes the menu.
  await expect(page).toHaveURL(/\/projects\/[^/]+$/);
  await expect(sidebar).not.toBeInViewport();

  await page.getByRole("button", { name: "Open menu" }).click();
  await sidebar.getByRole("link", { name: "Progress", exact: true }).click();
  await expect(page).toHaveURL(/\/progress$/);
  await expect(sidebar).not.toBeInViewport();
  // The page's action takes its own row, so the heading reads in full.
  const heading = page.getByRole("heading", { name: "Progress", exact: true });
  expect(await heading.evaluate((h) => h.scrollWidth <= h.clientWidth)).toBe(true);
  await expect(page.getByRole("button", { name: "Record progress update" })).toBeInViewport({ ratio: 1 });
  // A phone has no hover: each location's record button shows without one, and the row fits the screen.
  const record = page.getByRole("button", { name: /^Record progress at / }).first();
  await record.scrollIntoViewIfNeeded();
  await expect(record).toBeInViewport({ ratio: 1 });
  expect(await record.evaluate((b) => getComputedStyle(b).opacity)).toBe("1");

  // Tapping beside the menu closes it.
  await page.getByRole("button", { name: "Open menu" }).click();
  await expect(sidebar).toBeInViewport({ ratio: 1 });
  await page.mouse.click(370, 400);
  await expect(sidebar).not.toBeInViewport();
  noErrors();
});

test("on a phone, the site screens fit the width: progress, AI observations and a measurement's rows", async ({ page }) => {
  const noErrors = watchConsole(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("combobox", { name: "Switch project", exact: true }).click();
  await page.getByRole("option", { name: /Whitefield/ }).click();
  await expect(page).toHaveURL(/\/projects\/[^/]+$/);
  const project = page.url();
  const fits = () => page.locator("main").evaluate((m) => m.scrollWidth <= m.clientWidth);

  for (const [screen, ready] of [
    ["progress", "Planned by today"],
    ["observations", "Review queue"],
    ["measurements", "Measurements"],
  ] as const) {
    await page.goto(`${project}/${screen}`);
    await expect(page.getByText(ready, { exact: true }).first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(await fits(), `${screen} is wider than the phone`).toBe(true);
  }

  // A measurement's rows are cards on a phone: every dimension and the total show without scrolling sideways.
  await page.getByRole("button", { name: "Record measurement" }).click();
  const dialog = page.getByRole("dialog", { name: "Record a measurement" });
  for (const k of ["nos", "length", "breadth", "height"]) await expect(dialog.getByLabel(`Row 1 ${k}`)).toBeInViewport({ ratio: 1 });
  await dialog.getByLabel("Row 1 nos").fill("2");
  await dialog.getByLabel("Row 1 length").fill("4");
  await expect(dialog.getByLabel("Total quantity")).toContainText("8");
  noErrors();
});
