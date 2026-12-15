import { expect, type Page, test } from "@playwright/test";
import { login, newProject, pick, signInByPhone, uniqueCode, watchConsole } from "./helpers";

/**
 * Screens offer only what the signed-in role may do (ADR 0019): a button the API would refuse is not shown, and a
 * screen the role may only view is read-only. Each test signs in as the role a person would have.
 */

const api = async <T>(page: Page, method: "get" | "post", url: string, data?: unknown): Promise<T> => {
  const r = await page.request[method](`/api/v1${url}`, data === undefined ? undefined : { data });
  expect(r.ok(), `${method.toUpperCase()} ${url}: ${r.status()} ${await r.text()}`).toBe(true);
  return (await r.json()) as T;
};
const projectIdOf = async (page: Page, name: string) => (await api<{ id: string; name: string }[]>(page, "get", "/projects")).find((p) => p.name === name)!.id;

test("a planning engineer reads the measurement book but cannot record a measurement", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page, "planner@navkar.demo");
  await pick(page, "Switch project", "Whitefield Residences");
  await page.getByRole("link", { name: "Measurement book", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Measurement book", exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Quantity" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Record measurement" })).toHaveCount(0);
  noErrors();
});

test("a site engineer sees where a BOQ item is assigned, without the controls to change it", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page, "site@navkar.demo");
  await pick(page, "Switch project", "Whitefield Residences");
  await page.getByRole("link", { name: "BOQ", exact: true }).click();

  // An assigned item and a draft item with nothing assigned yet: neither offers to assign or remove.
  for (const code of ["2.4", "6.1"]) {
    await page.getByPlaceholder("Search code or description").fill(code);
    const row = page.locator(".ag-row", { has: page.getByRole("gridcell", { name: code, exact: true }) }).first();
    await row.locator('[col-id="assigned"] button').click();
    const drawer = page.getByRole("dialog");
    await expect(drawer.getByText("Current assignments")).toBeVisible();
    await expect(drawer.getByText(/^(Nothing assigned yet\.|.+%\sdone)$/).first()).toBeVisible();
    await expect(drawer.getByRole("button", { name: /^Spread/ })).toHaveCount(0);
    await expect(drawer.getByRole("button", { name: "Assign", exact: true })).toHaveCount(0);
    await expect(drawer.getByRole("radio", { name: "Spread over many" })).toHaveCount(0);
    await expect(drawer.getByRole("button", { name: "Remove assignment" })).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath(`site-engineer-allocations-${code}.png`) });
    await drawer.getByRole("button", { name: "Close" }).click();
  }
  noErrors();
});

test("a project manager opens the company settings they may view, read-only, and reaches the progress stages", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page, "pm@navkar.demo");
  await page.getByRole("link", { name: "Company settings" }).click();
  await expect(page.getByRole("heading", { name: "Company settings" })).toBeVisible();
  const tabs = page.getByRole("navigation", { name: "Settings sections" }).getByRole("link");
  // No users, roles or API keys: the project manager role has no view on them.
  await expect(tabs).toHaveText(["General", "Parties", "Approvals", "Home screens", "Progress stages"]);
  await expect(page.getByText("Your role cannot change these.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save settings" })).toHaveCount(0);

  await tabs.filter({ hasText: "Progress stages" }).click();
  await expect(page).toHaveURL(/\/settings\/stages$/);
  await expect(page.getByRole("table", { name: "Building projects: stages by category" })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("pm-progress-stages.png"), fullPage: true });

  // Sections the role may not view are not there by address either.
  await page.goto("/settings/integrations");
  await expect(page.getByText("Your role does not manage API keys.")).toBeVisible();
  noErrors();
});

test("a custom role gets the buttons of the actions it has, not the ones next to them", async ({ page, browser }) => {
  const noErrors = watchConsole(page);
  await login(page, "admin@navkar.demo");
  const code = uniqueCode("RG");
  // A project with no periods yet, so the role may open the first one.
  await newProject(page, "Building", code, `Role gating ${code}`);
  const buildingId = await projectIdOf(page, "Whitefield Residences");
  // A draft on the road project: the building project's variation numbers stay as the variations spec expects them.
  const roadId = await projectIdOf(page, "SH-17 Widening, km 0 to 24");
  const variation = await api<{ id: string }>(page, "post", `/projects/${roadId}/variations`, { title: `Draft to keep ${code}`, reason: "design_change" });
  const role = await api<{ key: string }>(page, "post", "/roles", {
    name: `Clerk ${code}`,
    allProjects: true,
    // Opens periods (create) without changing them (edit); edits variations and measurements but deletes neither.
    permissions: { projects: ["view"], periods: ["view", "create"], variations: ["view", "edit"], measurements: ["view", "create", "edit"], boq: ["view"] },
    fields: [],
  });
  const phone = `+9190000${String(Date.now()).slice(-5)}`;
  await api(page, "post", "/members", { name: `Clerk ${code}`, phone, email: `${code.toLowerCase()}@navkar.demo`, role: role.key, projectIds: [] });
  const measurements = await api<{ id: string; status: string; createdBy: { name: string } | null }[]>(page, "get", `/projects/${buildingId}/measurements`);
  const othersDraft = measurements.find((m) => m.status === "draft" && m.createdBy?.name === "Ravi Kumar")!;
  expect(othersDraft, "the seed's draft measurement").toBeTruthy();

  const clerk = await browser.newPage();
  const clerkErrors = watchConsole(clerk);
  await signInByPhone(clerk, phone);
  await expect(clerk.getByRole("heading", { name: "Portfolio", exact: true })).toBeVisible();

  // Create on periods opens one.
  await pick(clerk, "Switch project", `Role gating ${code}`);
  await clerk.getByRole("link", { name: "Period reviews" }).click();
  await expect(clerk.getByRole("button", { name: "Open first period" })).toBeVisible();

  // Edit on variations changes a draft, delete on them removes it.
  await clerk.goto(`/projects/${roadId}/variations/${variation.id}`);
  await expect(clerk.getByRole("button", { name: "Add line" })).toBeVisible();
  await expect(clerk.getByRole("button", { name: "Delete draft" })).toHaveCount(0);

  // Edit on measurements changes someone else's draft, delete removes it.
  await clerk.goto(`/projects/${buildingId}/measurements/${othersDraft.id}`);
  await expect(clerk.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(clerk.getByRole("button", { name: "Delete draft" })).toHaveCount(0);
  clerkErrors();
  await clerk.close();
  noErrors();
});
