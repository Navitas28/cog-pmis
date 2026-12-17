/**
 * Help video 1.2, "The Portfolio - your company at a glance" (docs/video-series.md, section 4), from walkthrough step
 * 01 and the demo script, section 1. The director reads the Portfolio of the rich sample company, top to bottom.
 * The series plans ten seconds of an empty Portfolio first; a second company in one take would mean a second sign-in,
 * so the empty state is told in one line instead.
 */
import { expect } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { createRichCompany, fixClockToday, PEOPLE, RICH, signInOffCamera } from "../../tools/help-videos/sample-company";

defineVideo({
  id: "1.2-portfolio",
  title: "The Portfolio - your company at a glance",

  async setup(page) {
    await fixClockToday(page);
    createRichCompany();
    await signInOffCamera(page, PEOPLE.director);
    await page.goto("/");
    await expect(page.getByRole("link", { name: RICH.building.name })).toBeVisible();
    await expect(page.getByText("Approvals waiting", { exact: true }).first()).toBeVisible();
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("What the Portfolio shows"),
    step("The Portfolio is the first page you see after you sign in. It shows every project of your company, on one page.", async ({ page }) => {
      await point(page.getByRole("heading", { name: "Portfolio", exact: true }));
    }),
    step("On your first day it is empty, and New project is where you start. Here, the company already runs two projects."),
    step("The tiles at the top sum up the company. The contract value of both projects is ₹114.80 Cr.", async ({ page }) => {
      await point(page.getByText("Contract value", { exact: true }).first());
    }),
    step("Work done is the value of the work built so far. Net cash is the money received, minus what you paid to vendors.", async ({ page }) => {
      await point(page.getByText("Work done (value)", { exact: true }));
      await point(page.getByText("Received minus paid to vendors", { exact: true }));
    }),

    chapter("Project status and the plan marker"),
    step("The map shows where each project is, coloured by its status. Orange means delayed.", async ({ page }) => {
      // The map's legend comes before the projects' status badges.
      await point(page.getByText("Delayed", { exact: true }).first());
    }),
    step("Below, each project has a card, with its progress weighted by value.", async ({ page }) => {
      await scrollTo(page.getByRole("link", { name: RICH.road.name }));
      await point(page.getByRole("link", { name: RICH.road.name }).getByText("Progress", { exact: true }));
    }),
    step("The dark marker on the bar shows where the baseline plans you to be today. The baseline is the frozen copy of the plan you measure against.", async ({ page }) => {
      await point(page.getByRole("link", { name: RICH.road.name }).getByText("Planned today", { exact: true }));
    }),
    step("The red figure is how far behind plan the project is, in percentage points. 40 percent done against 45 planned is 5 points behind.", async ({ page }) => {
      await point(page.getByRole("link", { name: RICH.road.name }).getByText(/pts\)$/));
    }),
    step("Click a card to open its project. Video 1.3 explains the project's Overview."),

    chapter("Needs attention"),
    step("Needs attention lists what to act on, project by project.", async ({ page }) => {
      await scrollTo(page.getByText("Needs attention", { exact: true }));
      await point(page.getByText("Needs attention", { exact: true }));
    }),
    step("A recovery action that is overdue. A month that has ended and waits to be closed. Work behind the baseline.", async ({ page }) => {
      const road = page.getByRole("region", { name: `Needs attention: ${RICH.road.name}` });
      await point(road.getByText(/recovery action/).first());
      await point(road.getByText(/Period ended/));
      await point(road.getByText(/Delayed: behind/));
    }),
    step("And observations from the camera AI to review, where the site and the camera disagree. Click any line to go straight to it.", async ({ page }) => {
      await point(page.getByRole("region", { name: `Needs attention: ${RICH.road.name}` }).getByText(/AI observations to review/));
    }),

    chapter("Approvals waiting"),
    step("Approvals waiting lists what waits for your decision: measurements, variations and bills.", async ({ page }) => {
      await scrollTo(page.getByText("Approvals waiting", { exact: true }));
      await point(page.getByText("Approvals waiting", { exact: true }));
    }),
    step("Each line names the project, the amount and the day it was sent. Click Review to open it and decide.", async ({ page }) => {
      await point(page.getByLabel(/^Review: /).first());
    }),
    step("Nobody approves their own work, so what you sent yourself waits for someone else."),

    chapter("Money position"),
    step("Money position follows the money of all projects: what you billed, what the customer certified, and what you received.", async ({ page }) => {
      await scrollTo(page.getByText("Money position", { exact: true }));
      await point(page.getByText("Billed to date", { exact: true }));
      await point(page.getByText("Certified to date", { exact: true }));
    }),
    step("Due from customers is certified but not yet paid. Retention held is the share of each bill the customer keeps back until later.", async ({ page }) => {
      await point(page.getByText("Due from customers").first());
      await point(page.getByText("Retention held").first());
    }),

    chapter("Cash flow vs budget"),
    step(
      "Cash flow vs budget compares money in and out with the baseline plan and the budget, from start to finish.",
      async ({ page }) => {
        // The chart in the middle of the screen, so its lines show whole.
        await scrollTo(page.getByText("Paid to date", { exact: true }).locator("xpath=ancestor::*[.//canvas][1]//canvas").first());
        await point(page.getByText("Cash flow vs budget", { exact: true }));
      },
      { poster: true },
    ),
    step("Solid lines are what happened up to today. Dashed lines are the plan, the budget and the forecast ahead.", async ({ page }) => {
      await point(page.getByText("Received to date", { exact: true }));
    }),
    step("Each role sees the tiles it needs, and only the roles that may see money see amounts."),
  ],
});
