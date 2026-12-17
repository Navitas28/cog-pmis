/**
 * Help video 3.1, "Create a building project" (docs/video-series.md, section 4), from walkthrough step 03
 * (docs/guides/walkthrough/03-create-building-project.md), actions 1 to 7. Customer-worded narration; the guide stays
 * tester-worded. Giving people their projects (action 8) is video 2.1. The project typed here is the one every later
 * video of playlist 3 starts from (tools/help-videos/states.ts).
 */
import { expect, type Locator } from "@playwright/test";
import { chapter, defineVideo, point, step } from "../../tools/help-videos/recorder";
import { createCompany, PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { fixClock, project } from "../../tools/help-videos/states";

/** Types into a field the way a person does, a key at a time. */
async function type(field: Locator, text: string) {
  await field.click();
  await field.pressSequentially(text, { delay: 55 });
}

defineVideo({
  id: "3.1-create-building-project",
  title: "Create a building project",

  async setup(page) {
    await fixClock(page);
    createCompany();
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto("/");
    await expect(page.getByRole("button", { name: "New project" })).toBeVisible();
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Building or road"),
    step("A project holds everything about one job: where the work is, the BOQ, the schedule, progress and bills. You make it once, and your team works in it."),
    step("On the Portfolio, click New project.", async ({ page }) => {
      await page.getByRole("button", { name: "New project" }).click();
      await expect(page.getByText("1. Project type")).toBeVisible();
    }),
    step("First, choose the type of project. A building project lays out its work as a tree of towers and floors, and reports progress by stage.", async ({ page }) => {
      await point(page.getByText("Residential, commercial or institutional buildings."));
    }),
    step("A road project works along the road, by kilometre. The type cannot be changed later, so choose with care.", async ({ page }) => {
      await point(page.getByText("Highways, expressways, widening and rural roads."));
    }),
    step("This one is a residential building. Click Building.", async ({ page }) => {
      await page.getByRole("button", { name: /^Building/ }).click();
      await expect(page.getByText("2. Details")).toBeVisible();
    }),

    chapter("Name, code and customer"),
    step("Leave Start empty chosen. If your plan is in MS Project or Primavera, there is another way, shown in playlist 4.", async ({ page }) => {
      await point(page.getByRole("tab", { name: "Start empty" }));
    }),
    step("Type the project name, and a short code of your own. The code is used in reports and exports, so keep it short.", async ({ page }) => {
      await type(page.getByLabel("Project name"), project().name);
      await type(page.getByLabel("Project code"), project().code);
    }),
    step("Next, the customer: the company you build for. Bills and approvals go to them. Choose Add new customer, and type the name.", async ({ page }) => {
      // A native list: the pointer goes to it, and the choice shows in it.
      const customer = page.getByRole("combobox", { name: "Customer", exact: true });
      await customer.hover();
      await customer.selectOption({ label: "+ Add new customer" });
      await type(page.getByLabel("New customer name"), PEOPLE.customer);
    }),
    step("The next time, the customer is already in the list.", async ({ page }) => {
      await point(page.getByRole("combobox", { name: "Customer", exact: true }));
    }),
    step(
      "Add the city, and the start and finish dates of the contract. The finish date is the target for the whole project.",
      async ({ page }) => {
        await type(page.getByLabel("City"), project().city);
        await page.getByLabel("Start date").fill(project().startDate);
        await page.getByLabel("Finish date").fill(project().endDate);
        await point(page.getByLabel("Finish date"));
      },
      // The poster, for the thumbnail: the filled-in details.
      { poster: true },
    ),

    chapter("Create"),
    step("Click Create project.", async ({ page }) => {
      await page.getByRole("button", { name: "Create project" }).click();
      await expect(page.getByText("No locations yet")).toBeVisible();
    }),
    step("Your project is ready, and it opens on Locations, the first thing to set up. Video 3.2 shows how.", async ({ page }) => {
      await point(page.getByText("No locations yet"));
    }),
    step("The project menu on the left holds every part of the project, in groups: Plan, Execution and Commercial.", async ({ page }) => {
      await point(page.getByRole("link", { name: "Overview", exact: true }));
    }),
    step("Click Overview. Under the project name, you see its code, its type and its customer.", async ({ page }) => {
      await page.getByRole("link", { name: "Overview", exact: true }).click();
      await expect(page.getByText(PEOPLE.customer).first()).toBeVisible();
      await point(page.getByText(PEOPLE.customer).first());
    }),

    chapter("If you skip the customer"),
    step("You can create a project without a customer, if you do not know it yet. The project then shows Setup incomplete beside its name."),
    step("Nothing stops you from planning. Only running bills wait, until you set the customer in Project settings.", async ({ page }) => {
      await point(page.getByRole("link", { name: "Project settings" }));
    }),
  ],
});
