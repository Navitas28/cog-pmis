import { expect, test } from "@playwright/test";
import { login, watchConsole } from "./helpers";

/**
 * Backlog B2: admins manage adapter API keys in the company settings. The test posts an observation that fails
 * validation, so the key is checked but nothing is stored in the seeded data the other specs share.
 */
test("admin creates an API key, an adapter uses it, the admin revokes it", async ({ page, request }) => {
  const noErrors = watchConsole(page);
  const name = `E2E adapter ${Date.now().toString(36)}`;
  await login(page, "admin@navkar.demo");
  await page.getByRole("link", { name: "Company settings" }).click();
  await page.getByRole("link", { name: "Integrations", exact: true }).click();
  await expect(page.getByRole("heading", { name: "API keys" })).toBeVisible();

  await page.getByRole("button", { name: "Create API key" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByRole("button", { name: "Create key" }).click();
  await expect(dialog.getByText("Copy the key now. It is not shown again.")).toBeVisible();
  const key = (await dialog.getByLabel("API key").inputValue()).trim();
  expect(key).toMatch(/^pmis_[0-9a-f]{8}_/);
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();

  const row = page.getByRole("row", { name: new RegExp(name) });
  await expect(row).toContainText(`pmis_${key.split("_")[1]}_`);
  await expect(row).toContainText("Never");

  const post = () => request.post("/api/v1/observations", { headers: { authorization: `Bearer ${key}` }, data: {} });
  // Authenticated, then refused for its content: the key works.
  expect((await post()).status()).toBe(400);
  await page.reload();
  await expect(row).toContainText("Just now");

  await row.getByRole("button", { name: "Revoke" }).click();
  await expect(dialog.getByText(/Systems using this key stop working at once/)).toBeVisible();
  await dialog.getByRole("button", { name: "Revoke key" }).click();
  await expect(page.getByText("API key revoked")).toBeVisible();
  await expect(row).toContainText("Revoked");
  await expect(row.getByRole("button", { name: "Revoke" })).toHaveCount(0);
  expect((await post()).status()).toBe(401);
  noErrors();
});

test("the integrations section is for roles with the integrations module only", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page);
  await page.goto("/settings/integrations");
  await expect(page.getByText("Your role does not manage API keys.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create API key" })).toHaveCount(0);
  noErrors();
});
