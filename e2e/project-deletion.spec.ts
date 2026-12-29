import { expect, test } from "@playwright/test";
import { login, uniqueCode } from "./helpers";

/** Deleting a project (ADR 0045): an admin, from the project settings, after one question. */
test("an admin deletes a project from its settings; a project manager is not offered it", async ({ page, browser }) => {
  const code = uniqueCode("DEL");
  const name = `Delete me ${code}`;
  await login(page);
  const created = await page.request.post("/api/v1/projects", { data: { code, name, vertical: "building" } });
  const { id } = await created.json();

  await page.goto(`/projects/${id}/settings`);
  await expect(page.getByRole("heading", { name: "Customer", exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete project" })).toHaveCount(0);

  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  await login(admin, "admin@navkar.demo");
  await admin.goto(`/projects/${id}/settings`);
  const open = admin.getByRole("button", { name: "Delete project" });
  const dialog = admin.getByRole("dialog", { name: `Delete ${name}?` });

  await open.click();
  await expect(dialog).toContainText("Do you still want to delete it?");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeVisible();

  await open.click();
  await admin.screenshot({ path: test.info().outputPath("delete-popup.png") });
  await dialog.getByRole("button", { name: "Delete permanently" }).click();
  await expect(admin.getByText(`${name} deleted`)).toBeVisible();
  await expect(admin.getByRole("heading", { name: "Portfolio", exact: true })).toBeVisible();
  await expect(admin.getByText(code)).toHaveCount(0);

  await admin.goto(`/projects/${id}/boq`);
  await expect(admin.getByText("This project does not exist")).toBeVisible();
  // The demo project shows what the question lists when there is work in it; it is not deleted here.
  const projects = await (await admin.request.get("/api/v1/projects")).json();
  await admin.goto(`/projects/${projects.find((p: { code: string }) => p.code === "WFR-01").id}/settings`);
  await admin.getByRole("button", { name: "Delete project" }).click();
  await expect(admin.getByRole("dialog")).toContainText(/You will lose:.*running bills.*progress updates/s);
  await admin.screenshot({ path: test.info().outputPath("delete-popup-full.png") });
  await adminContext.close();
});
