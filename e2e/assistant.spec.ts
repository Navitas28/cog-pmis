import { expect, test } from "@playwright/test";
import { login, watchConsole } from "./helpers";

/**
 * Cortex Analyst (ADR 0044) on the seeded companies, without a language model: only its known questions answer here,
 * which is what a person sees before GEMINI_API_KEY is set.
 */
test("the floating window answers a suggested question, starts over, and opens as a page with its history", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page, "admin@navkar.demo");

  await page.getByRole("button", { name: "Ask Cortex Analyst" }).click();
  const chat = page.getByRole("dialog", { name: "Cortex Analyst" });
  await expect(chat.getByRole("heading", { name: "What would you like to know?" })).toBeVisible();
  // The window has room for four suggestions; the page shows them all.
  const suggestions = chat.locator("button.rounded-xl");
  await expect(suggestions).toHaveCount(4);
  await expect(chat.getByText("Your company's admins can see the questions asked here.")).toBeVisible();

  await chat.getByRole("button", { name: "What is waiting for my approval?" }).click();
  await expect(chat.getByText(/waiting for you|Nothing is waiting for your approval/)).toBeVisible();
  await chat.getByRole("button", { name: "New chat" }).click();
  await expect(chat.getByRole("heading", { name: "What would you like to know?" })).toBeVisible();
  await expect(chat.getByRole("button", { name: "New chat" })).toBeDisabled();

  await chat.getByRole("button", { name: "Open as a page" }).click();
  await expect(page.getByRole("heading", { name: "Cortex Analyst", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Conversations" }).click();
  await expect(page.getByText("What is waiting for my approval?")).toBeVisible();
  await expect(page.getByText("You see the questions of everyone in the company.")).toBeVisible();
  await page.getByRole("tab", { name: "Usage" }).click();
  await expect(page.getByText("Without the language model")).toBeVisible();
  noErrors();
});

test("a site engineer has the assistant but not its usage, and is told admins see the questions", async ({ page }) => {
  const noErrors = watchConsole(page);
  await login(page, "site@navkar.demo");
  await page.goto("/analyst?tab=usage");
  // A link to Usage opens the conversation for anyone but an admin.
  await expect(page.getByRole("heading", { name: "What would you like to know?" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Usage" })).toHaveCount(0);
  await page.getByRole("tab", { name: "Conversations" }).click();
  await expect(page.getByText(/Nothing asked yet|Your company's admins can see your questions/)).toBeVisible();
  noErrors();
});
