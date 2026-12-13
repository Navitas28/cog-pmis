import { expect, type Page, test } from "@playwright/test";
import { oneAtATime } from "./helpers";

/**
 * Phone sign-in (backlog E1, ADR 0016). Demo companies never get a real SMS, so the screen shows the code.
 * Other test files sign the same demo people in from parallel workers; each flow here holds that phone's login lock.
 */

const codeShown = async (page: Page) => (await page.getByText(/Your code is \d{6}/).textContent())!.match(/\d{6}/)![0];
const otherCode = (code: string) => (code === "000000" ? "111111" : "000000");

test("a project manager signs in with the code sent to their phone", async ({ page }) => {
  await oneAtATime("login-+919000000002", () => phoneSignIn(page));
  const me = await (await page.request.get("/api/v1/auth/me")).json();
  expect(me).toMatchObject({ identity: { name: "Vikram Shetty" }, tenant: { code: "navkar" }, role: "project_manager" });
});

async function phoneSignIn(page: Page) {
  await page.goto("/login");
  await expect(page.getByText("Enter your mobile number to get a sign-in code")).toBeVisible();
  await page.screenshot({ path: "test-results/login-phone.png" });

  // A number that is not a mobile number never leaves the screen.
  await page.getByLabel("Mobile number").fill("12345");
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByRole("alert")).toHaveText("Enter a valid mobile number. Pick the country code first if it is not yours.");

  await page.getByLabel("Mobile number").fill("90000 00002");
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByText("We sent a 6-digit code to +91 90000 00002")).toBeVisible();
  await expect(page.getByLabel("Sign-in code")).toBeFocused();
  await expect(page.getByText(/^Resend code in \d+s$/)).toBeVisible();
  const code = await codeShown(page);

  await page.getByLabel("Sign-in code").fill(otherCode(code));
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("The code is not correct. 4 tries left.");
  await page.screenshot({ path: "test-results/login-code.png" });

  await page.getByRole("button", { name: "Use code" }).click();
  await expect(page.getByLabel("Sign-in code")).toHaveValue(code);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Portfolio", exact: true })).toBeVisible();
}

test("five wrong codes lock the attempt until a new code is sent", async ({ page }) => {
  test.setTimeout(90_000);
  await oneAtATime("login-+919000000003", () => lockAndRecover(page));
  const me = await (await page.request.get("/api/v1/auth/me")).json();
  expect(me).toMatchObject({ identity: { name: "Ravi Kumar" }, role: "site_engineer" });
});

async function lockAndRecover(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Mobile number").fill("+91 90000 00003");
  await page.getByRole("button", { name: "Send code" }).click();
  const code = await codeShown(page);
  const input = page.getByLabel("Sign-in code");
  for (const left of ["4 tries", "3 tries", "2 tries", "1 try"]) {
    await input.fill(otherCode(code));
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveText(`The code is not correct. ${left} left.`);
  }
  await input.fill(otherCode(code));
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Too many wrong codes. Ask for a new code.");
  // Locked: even the right code no longer works.
  await input.fill(code);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Too many wrong codes. Ask for a new code.");
  await page.screenshot({ path: "test-results/login-locked.png" });

  // After the resend wait, a new code signs in.
  await page.getByRole("button", { name: "Resend code" }).click({ timeout: 40_000 });
  await expect(page.getByLabel("Sign-in code")).toHaveValue("");
  await expect(page.getByRole("alert")).toHaveCount(0);
  const fresh = await codeShown(page);
  await page.getByLabel("Sign-in code").fill(fresh);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Portfolio", exact: true })).toBeVisible();
}

test("company admins can still sign in with email and password; others cannot", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Company admin? Use email and password" }).click();
  await expect(page.getByText("Company admins can sign in with email and password")).toBeVisible();
  await page.screenshot({ path: "test-results/login-password.png" });

  await page.getByLabel("Email").fill("pm@navkar.demo");
  await page.getByLabel("Password").fill("demo1234");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Email or password is incorrect");

  await page.getByLabel("Email").fill("admin@navkar.demo");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Portfolio", exact: true })).toBeVisible();

  // Back on the login screen, the phone is the default again.
  await page.request.post("/api/v1/auth/logout");
  await page.goto("/login");
  await expect(page.getByLabel("Mobile number")).toBeVisible();
});
