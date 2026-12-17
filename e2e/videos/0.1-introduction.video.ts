/**
 * Help video 0.1, "What it does and how this series works" (docs/video-series.md, sections 4 and 5): the introduction
 * draft narration of section 5, nearly word for word, over the screens of the rich sample company. The director walks
 * the building project's menu in the order the work happens, then the Users page, then back to the Portfolio.
 * The Users page's Mobile column is blurred while it is on screen.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, step } from "../../tools/help-videos/recorder";
import { createRichCompany, fixClockToday, PEOPLE, RICH, signInOffCamera } from "../../tools/help-videos/sample-company";

/** Opens a page of the project menu, as a person does, and waits for its heading. */
async function openFromMenu(page: Page, link: string | RegExp, heading: string | RegExp) {
  await page.getByRole("link", { name: link, exact: typeof link === "string" }).first().click();
  await expect(page.getByRole("heading", { name: heading }).first()).toBeVisible();
  await page.waitForLoadState("networkidle");
}

/** Blurs the second column of the Users table, the mobile numbers. */
const MASK_MOBILES = "main table td:nth-child(2) { color: transparent !important; text-shadow: 0 0 8px rgba(31, 36, 48, 0.7) !important; }";

defineVideo({
  id: "0.1-introduction",
  title: "What it does and how this series works",

  async setup(page) {
    await fixClockToday(page);
    createRichCompany();
    await signInOffCamera(page, PEOPLE.director);
    await page.goto("/");
    await expect(page.getByRole("link", { name: RICH.building.name })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Who it is for"),
    step("Welcome to Cognecto PMIS. It is project management software for contractors who build buildings and roads.", async ({ page }) => {
      await point(page.getByRole("heading", { name: "Portfolio", exact: true }));
    }),
    step(
      "Directors, project managers, quantity surveyors, planners and site engineers all work in it, each with their own view.",
      async ({ page }) => {
        await point(page.getByText("Contract value", { exact: true }).first());
      },
      { poster: true },
    ),

    chapter("One set of records"),
    step("Everything starts with your company. Your company has projects, and each project is either a building or a road.", async ({ page }) => {
      await page.getByRole("link", { name: RICH.building.name }).click();
      await expect(page.getByRole("heading", { name: RICH.building.name })).toBeVisible();
      await page.waitForLoadState("networkidle");
    }),
    step("First, you set out where the work happens. On a building, that is the site, the towers and the floors.", async ({ page }) => {
      await openFromMenu(page, "Locations", "Locations");
    }),
    step("On a road, it is the chainage, the distance along the road, split into stretches."),
    step("Next comes the BOQ, the bill of quantities. It lists every item of work with its quantity and rate.", async ({ page }) => {
      await openFromMenu(page, "BOQ", "BOQ");
      await expect(page.getByRole("gridcell").first()).toBeVisible();
    }),
    step("You import it from the Excel file you already have, and place each quantity on the floors or stretches where it will be built."),
    step("Then the schedule. Bring it from Excel, MS Project or Primavera, link it to the BOQ, and freeze it as your baseline, the plan you measure against.", async ({ page }) => {
      await openFromMenu(page, "Schedule", "Schedule");
    }),
    step("Every day, the site reports progress, with photos. Nothing is ever overwritten. A mistake is corrected with a new entry and a reason.", async ({ page }) => {
      await openFromMenu(page, "Progress", "Progress");
    }),
    step("Measurements go into the measurement book, and approved measurements become your running bills to the customer.", async ({ page }) => {
      await openFromMenu(page, "Measurement book", "Measurement book");
      await openFromMenu(page, "Running bills", "Running bills");
    }),
    step("If the customer changes the scope, you raise a variation, so the original contract is always kept.", async ({ page }) => {
      await openFromMenu(page, "Variations", "Variations");
    }),
    step("Every month, you set targets, review what fell behind, and close the month with a report for your customer.", async ({ page }) => {
      await openFromMenu(page, "Period reviews", /Period/);
    }),
    step("And the dashboards, the maps and the 3D view all show the same numbers, so everyone sees one truth.", async ({ page }) => {
      await page.getByRole("link", { name: "3D view", exact: true }).click();
      await expect(page.locator("canvas").first()).toBeVisible();
      await page.waitForLoadState("networkidle");
    }),

    chapter("Who does what"),
    step("Your company admin, usually the director, adds the team and decides who sees which projects.", async ({ page }) => {
      await page.addStyleTag({ content: MASK_MOBILES });
      await page.getByRole("link", { name: "Company settings" }).click();
      await page.getByRole("link", { name: "Users", exact: true }).click();
      await expect(page.getByRole("cell", { name: PEOPLE.siteEngineer.name }).first()).toBeVisible();
    }),
    step("The project manager sets up the project, approves measurements and bills, and runs the monthly review.", async ({ page }) => {
      await point(page.getByRole("row", { name: new RegExp(PEOPLE.projectManager.name) }).getByRole("cell").first());
    }),
    step("The site engineer records progress and measurements.", async ({ page }) => {
      await point(page.getByRole("row", { name: new RegExp(PEOPLE.siteEngineer.name) }).getByRole("cell").first());
    }),
    step("Amounts such as rates and margins are shown only to the roles that need them. And nobody approves their own work."),

    chapter("How to use this series"),
    step("Each video shows one task, from start to finish, on a sample company. The names and figures in it are made up.", async ({ page }) => {
      await page.getByRole("link", { name: "Portfolio", exact: true }).click();
      await expect(page.getByRole("link", { name: RICH.road.name })).toBeVisible();
      await page.waitForLoadState("networkidle");
    }),
    step("If your company has no account yet, contact the Cognecto team at info@cognecto.com."),
    step("Watch the next video, Sign in and find your way around, first. Then follow the playlist for your role: director, project manager or site engineer."),
    step("Each video ends by pointing to the next one. Let's begin."),
  ],
});
