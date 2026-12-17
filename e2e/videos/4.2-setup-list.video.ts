/**
 * Help video 4.2, "The setup list - fill in what your file did not have" (docs/video-series.md, section 4), from
 * walkthrough steps 19 (actions 1 to 6) and 24 (actions 2 to 4): the Project setup card of a project made from a
 * schedule file, what each gap blocks, its fix links, and the customer set. Customer-worded narration; the guides stay
 * tester-worded. Starts on M1 (tools/help-videos/states-import.ts), the project of video 4.1, and ends on M1 with its
 * customer set, the start of video 4.3.
 */
import { expect, type Locator } from "@playwright/test";
import { TAMARIND } from "../../tools/help-videos/import-files";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { fixClock } from "../../tools/help-videos/states";
import { buildImportState } from "../../tools/help-videos/states-import";

/** Types into a field the way a person does, a key at a time. */
async function type(field: Locator, text: string) {
  await field.click();
  await field.pressSequentially(text, { delay: 55 });
}

defineVideo({
  id: "4.2-setup-list",
  title: "The setup list - fill in what your file did not have",

  async setup(page) {
    await fixClock(page);
    const { projectId } = await buildImportState("M1");
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto(`/projects/${projectId}`);
    await expect(page.getByRole("heading", { name: "Project setup" })).toBeVisible();
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("To fix and warnings"),
    step("A project made from a schedule file has its plan, but not yet everything a contract needs. The Project setup card on its home lists what is missing.", async ({ page }) => {
      await point(page.getByRole("heading", { name: "Project setup" }));
    }),
    step("Red items are to fix: each one stops some actions until you fix it. Here there are 4.", async ({ page }) => {
      await point(page.getByRole("list", { name: "Setup checks" }).getByRole("listitem").first());
    }),
    step("Amber items are warnings. They stop nothing, and fixing them makes your figures more complete.", async ({ page }) => {
      await point(page.getByRole("list", { name: "Setup checks" }).getByRole("listitem").nth(1));
    }),

    chapter("What each gap blocks"),
    step(
      "Each line says what it blocks. 9 BOQ items have no rate, so the BOQ cannot be submitted for approval, and no running bill can be made.",
      async ({ page }) => {
        await point(page.getByRole("listitem", { name: /BOQ items have no rate/ }).getByText(/^Blocks:/));
      },
      { poster: true },
    ),
    step("The contract has no customer, because the file did not name one. That stops running bills too.", async ({ page }) => {
      await point(page.getByRole("listitem", { name: /contract has no customer/ }).getByText(/contract has no customer/));
    }),
    step("Setup incomplete, beside the project name, says the same on every page, and on the Portfolio.", async ({ page }) => {
      await point(page.getByRole("button", { name: "Setup incomplete" }));
    }),
    step("Open Running bills. The banner lists what is missing, and New bill stays off until it is fixed.", async ({ page }) => {
      await page.getByRole("link", { name: "Running bills", exact: true }).click();
      await expect(page.getByRole("region", { name: "Missing data" })).toBeVisible();
      await point(page.getByRole("button", { name: "New bill" }));
    }),

    chapter("Fix links"),
    step("Every line has a link to the place where you fix it. Click Add rates.", async ({ page }) => {
      await page.getByRole("region", { name: "Missing data" }).getByRole("link", { name: "Add rates" }).click();
      await expect(page.getByRole("status").filter({ hasText: /BOQ items have no rate/ })).toBeVisible();
    }),
    step("The BOQ opens with only the items that have no rate, each under its group. You can type the rates here, in the Rate column.", async ({ page }) => {
      await point(page.getByRole("status").filter({ hasText: /BOQ items have no rate/ }));
    }),
    step("For a whole BOQ, importing the contract file is quicker. Video 4.3 shows how. Click Remove filter to see every item again.", async ({ page }) => {
      await page.getByRole("button", { name: "Remove filter" }).click();
      await expect(page.getByRole("button", { name: "Remove filter" })).toHaveCount(0);
    }),

    chapter("Set the customer"),
    step("Now the customer. Go back to Overview, and click Set the customer.", async ({ page }) => {
      await page.getByRole("link", { name: "Overview", exact: true }).click();
      await page.getByRole("button", { name: "Set the customer" }).click();
      await expect(page.getByRole("group", { name: "Customer" }).getByText("Not set")).toBeVisible();
    }),
    step("Project settings opens on the Customer card, which reads Not set. Choose Add new customer, and type the name.", async ({ page }) => {
      const card = page.getByRole("group", { name: "Customer" });
      await scrollTo(card);
      const customer = card.getByRole("combobox", { name: "Customer" });
      await customer.hover();
      await customer.selectOption({ label: "+ Add new customer" });
      await type(card.getByLabel("New customer name"), TAMARIND.customer);
    }),
    step("Click Save.", async ({ page }) => {
      await page.getByRole("group", { name: "Customer" }).getByRole("button", { name: "Save" }).click();
      await expect(page.getByText(`${TAMARIND.customer} is now the customer`)).toBeVisible();
    }),
    step("Back on the Overview, the customer line is gone from the card. The rates, quantities and units come with the contract BOQ.", async ({ page }) => {
      await page.getByRole("link", { name: "Overview", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Project setup" })).toBeVisible();
      await expect(page.getByRole("listitem", { name: /contract has no customer/ })).toHaveCount(0);
      await point(page.getByRole("list", { name: "Setup checks" }).getByRole("listitem").first());
    }),
    step("Once nothing red is left, the BOQ can be approved and running bills can be made. Warnings stay on the card until they are done."),
  ],
});
