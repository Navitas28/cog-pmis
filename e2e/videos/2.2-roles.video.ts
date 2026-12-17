/**
 * Help video 2.2, "Roles - what each person may do and which amounts they see" (docs/video-series.md, section 4),
 * from the demo script, section 5b. The director reads the three system roles, opens one, and makes a custom
 * "Planning engineer" role without money on camera. What a person with that role sees is told, not shown: showing it
 * would mean a second person signed in within the same take.
 */
import { expect } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { createRichCompany, fixClockToday, PEOPLE, RICH, signInOffCamera } from "../../tools/help-videos/sample-company";

defineVideo({
  id: "2.2-roles",
  title: "Roles - what each person may do and which amounts they see",

  async setup(page) {
    await fixClockToday(page);
    createRichCompany();
    await signInOffCamera(page, PEOPLE.director);
    await page.goto("/");
    await expect(page.getByRole("link", { name: RICH.building.name })).toBeVisible();
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("The three built-in roles"),
    step("This video is for the company admin, usually the director. A role decides what a person may do, and which amounts they see."),
    step("Click Company settings in the sidebar, then Roles.", async ({ page }) => {
      await page.getByRole("link", { name: "Company settings" }).click();
      await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Roles", exact: true }).click();
      await expect(page.getByRole("link", { name: "Site engineer" })).toBeVisible();
    }),
    step("Every company starts with three system roles: Admin, Project manager and Site engineer.", async ({ page }) => {
      await point(page.getByRole("link", { name: "Admin" }).getByText("Admin", { exact: true }));
      await point(page.getByRole("link", { name: "Site engineer" }).getByText("Site engineer", { exact: true }));
    }),
    step("The line under each role sums it up: the areas it works in, and the money it sees.", async ({ page }) => {
      await point(page.getByRole("link", { name: "Project manager" }).getByText(/^Views /));
    }),
    step("A site engineer sees no rates or amounts. On the right, you see how many people have each role.", async ({ page }) => {
      await point(page.getByRole("link", { name: "Site engineer" }).getByText(/no rates or amounts/));
      await point(page.getByRole("link", { name: "Site engineer" }).getByText(/user$/));
    }),
    step("The admin role always has every permission, so it cannot change.", async ({ page }) => {
      await point(page.getByText("Every permission", { exact: true }));
    }),

    chapter("What a role may do"),
    step("Click Project manager to open it.", async ({ page }) => {
      await page.getByRole("link", { name: "Project manager" }).click();
      await expect(page.getByRole("heading", { name: "What it may do" })).toBeVisible();
    }),
    step("Sees every project is off. So a project manager sees only the projects they are added to.", async ({ page }) => {
      await point(page.getByText("Sees every project", { exact: true }));
    }),
    step(
      "What it may do is a table. Each row is an area, such as BOQ or Variations. Each column is an action.",
      async ({ page }) => {
        await scrollTo(page.getByRole("rowheader", { name: /^BOQ/ }));
        await point(page.getByRole("rowheader", { name: /^BOQ/ }).getByText("BOQ", { exact: true }));
      },
      { poster: true },
    ),
    step("Every action needs view. Approve and reject let the role decide approval steps. Video 2.3 explains them.", async ({ page }) => {
      await point(page.getByRole("columnheader", { name: "Approve" }));
    }),

    chapter("Amounts a role sees"),
    step("Below, Amounts it sees has three tags.", async ({ page }) => {
      await scrollTo(page.getByRole("heading", { name: "Amounts it sees" }));
      await point(page.getByRole("heading", { name: "Amounts it sees" }));
    }),
    step("Contract rates and amounts is what the customer pays. Budget and cost is your own internal cost. Margin is the difference.", async ({ page }) => {
      await point(page.getByText("Contract rates and amounts", { exact: true }));
      await point(page.getByText("Budget and cost", { exact: true }));
      // The checkbox, not the word: the pointer would cover the tag's help text below it.
      await point(page.getByRole("checkbox", { name: "Margin" }));
    }),
    step("Without a tag, those amounts are left out everywhere: on screens, in Excel exports and in reports."),

    chapter("Make a new role"),
    step("Say your planning engineer keeps the schedule up to date, but must not see money. Click All roles, then New role.", async ({ page }) => {
      await page.getByRole("link", { name: "All roles" }).click();
      await page.getByRole("button", { name: "New role" }).click();
      await expect(page.getByRole("heading", { name: "New role" })).toBeVisible();
    }),
    step("Type the name, Planning engineer, and a short description.", async ({ page }) => {
      await page.getByRole("textbox", { name: "Name", exact: true }).pressSequentially("Planning engineer", { delay: 40 });
      await page.getByRole("textbox", { name: "Description" }).pressSequentially("Keeps the schedule up to date, no money", { delay: 30 });
    }),
    step("Tick view on Projects, Locations and BOQ. Then edit on Schedule, and create on Progress updates.", async ({ page }) => {
      await scrollTo(page.getByRole("checkbox", { name: "View BOQ" }));
      for (const name of ["View Projects", "View Locations", "View BOQ", "Edit Schedule", "Create Progress updates"]) {
        await page.getByRole("checkbox", { name, exact: true }).check();
      }
    }),
    step("Ticking an action ticks view for you.", async ({ page }) => {
      await point(page.getByRole("checkbox", { name: "View Schedule", exact: true }));
    }),
    step("Leave every amount empty, so this role sees no money. Click Create role.", async ({ page }) => {
      await scrollTo(page.getByRole("heading", { name: "Amounts it sees" }));
      await point(page.getByText("Contract rates and amounts", { exact: true }));
      await page.getByRole("button", { name: "Create role" }).click();
      await expect(page.getByRole("heading", { name: "Planning engineer" })).toBeVisible();
    }),
    step("Back in Roles, the new role is marked Custom, with no rates or amounts.", async ({ page }) => {
      await page.getByRole("link", { name: "All roles" }).click();
      const role = page.getByRole("link", { name: "Planning engineer" });
      await expect(role).toBeVisible();
      await point(role.getByText("Custom", { exact: true }));
      await point(role.getByText(/no rates or amounts/));
    }),

    chapter("Seeing it as that person"),
    step("Give the role to a person on the Users page, as video 2.1 shows.", async ({ page }) => {
      await point(page.getByRole("link", { name: "Planning engineer" }).getByText(/users?$/));
    }),
    step("When a planning engineer opens the BOQ, they see the quantities, with no rate or amount columns."),
    step("Their Portfolio leaves out the money tiles, and their Excel exports leave out every amount."),
    step("You can change a role at any time. Everyone with it follows the change straight away."),
  ],
});
