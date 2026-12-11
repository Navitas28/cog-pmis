import { expect, type Page } from "@playwright/test";

export async function login(page: Page, email = "pm@navkar.demo") {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("demo1234");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Portfolio", exact: true })).toBeVisible();
}

/** Fails the test on any browser console error or uncaught exception. */
export function watchConsole(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  return () => expect(errors, "browser console errors").toEqual([]);
}
