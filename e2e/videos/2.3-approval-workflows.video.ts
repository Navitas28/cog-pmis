/**
 * Help video 2.3, "Approval workflows - who approves what" (docs/video-series.md, section 4), from the demo script,
 * sections 1 and 2. The director reads the default one-step workflow, the sample company's own two-step variation
 * workflow, and adds a step from an amount to the running bill workflow on camera.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { createRichCompany, fixClockToday, PEOPLE, RICH, signInOffCamera } from "../../tools/help-videos/sample-company";

/** The card of one record type's workflow, found by its heading. */
const card = (page: Page, title: string) => page.locator("section").filter({ has: page.getByRole("heading", { name: title, exact: true }) });

defineVideo({
  id: "2.3-approval-workflows",
  title: "Approval workflows - who approves what",

  async setup(page) {
    await fixClockToday(page);
    createRichCompany();
    await signInOffCamera(page, PEOPLE.director);
    await page.goto("/");
    await expect(page.getByRole("link", { name: RICH.building.name })).toBeVisible();
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("The default: one step"),
    step("This video is for the company admin, usually the director. Approval workflows set who approves what, and in which order."),
    step("Click Company settings in the sidebar, then Approvals.", async ({ page }) => {
      await page.getByRole("link", { name: "Company settings" }).click();
      await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Approvals", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Running bill", exact: true })).toBeVisible();
    }),
    step("There is one workflow for each kind of record: variations, measurements, running bills and the BOQ.", async ({ page }) => {
      await point(page.getByRole("heading", { name: "Variation", exact: true }));
    }),
    step("A variation is an approved change to the confirmed BOQ. A running bill is the cumulative bill to your customer."),
    step("Measurements use the default: one step, where any project manager on the project approves.", async ({ page }) => {
      const m = card(page, "Measurement");
      await scrollTo(m.getByRole("heading", { name: "Measurement", exact: true }));
      await point(m.getByText("Default", { exact: true }));
      await point(m.getByRole("combobox", { name: "Approver" }));
    }),
    step("A step can name a role, such as this one, or a named person."),
    step("Name a person when one person always decides, such as your chief engineer for measurements."),

    chapter("Add a step from an amount"),
    step(
      "Your company already added a second step to variations. From ₹1 Cr upward, the director approves too.",
      async ({ page }) => {
        const v = card(page, "Variation");
        await scrollTo(v.getByRole("heading", { name: "Variation", exact: true }));
        await point(v.getByRole("row", { name: "Step 2" }).getByText(/^From ₹/));
      },
      { poster: true },
    ),
    step("A smaller variation is approved at step 1."),
    step("Now do the same for running bills. Scroll to Running bill, and click Add step.", async ({ page }) => {
      const b = card(page, "Running bill");
      await scrollTo(b.getByRole("heading", { name: "Running bill", exact: true }));
      await b.getByRole("button", { name: "Add step" }).click();
      await expect(b.getByRole("row", { name: "Step 2" })).toBeVisible();
    }),
    step("Name the step Director, and keep the approver Any admin.", async ({ page }) => {
      const row = card(page, "Running bill").getByRole("row", { name: "Step 2" });
      await row.getByRole("textbox", { name: "Step name" }).pressSequentially("Director", { delay: 50 });
      await point(row.getByRole("combobox", { name: "Approver" }));
    }),
    step("In From amount, type the amount in rupees. Here, ₹50 L.", async ({ page }) => {
      const row = card(page, "Running bill").getByRole("row", { name: "Step 2" });
      await row.getByRole("textbox", { name: "From amount" }).pressSequentially("5000000", { delay: 60 });
      await point(row.getByText(/^From ₹/));
    }),
    step("Click Save steps. The workflow is now marked Set by your company.", async ({ page }) => {
      const b = card(page, "Running bill");
      await b.getByRole("button", { name: "Save steps" }).click();
      await expect(b.getByText("Set by your company", { exact: true })).toBeVisible();
      await point(b.getByText("Set by your company", { exact: true }));
    }),
    step("Every project of your company follows these steps."),
    step("A bill of ₹50 L or more now needs the director too. Use the default goes back to one step.", async ({ page }) => {
      await point(card(page, "Running bill").getByRole("button", { name: "Use the default" }));
    }),

    chapter("The submitter never approves"),
    step("Steps run in order. A bill waits at step 1 until it is approved, then moves to step 2.", async ({ page }) => {
      await point(card(page, "Running bill").getByRole("row", { name: "Step 1" }).getByRole("textbox", { name: "Step name" }));
    }),
    step("The person who submits a record never approves it, even when a step names them."),
    step("Any admin may also decide a step, and is asked when nobody the step names can."),
    step("Say the project manager submits a bill, and is the only project manager on the project. Step 1 then goes to an admin.", async ({ page }) => {
      await point(card(page, "Running bill").getByRole("row", { name: "Step 1" }).getByRole("combobox", { name: "Approver" }));
    }),
    step("Only roles with approve on that area are asked. You set that on the role, as video 2.2 shows."),
    step("You can change a workflow at any time. A record already submitted keeps the steps it started with."),
  ],
});
