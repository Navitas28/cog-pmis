/**
 * Help video 1.3, "The project Overview - one project at a glance" (docs/video-series.md, section 4), from the demo
 * script, sections 1b and 3, and walkthrough step 19. The project manager reads the Overview of the rich sample
 * company's building project, top to bottom. Its setup is complete, so the setup list is told in one line, not shown.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { createRichCompany, fixClockToday, PEOPLE, RICH, signInOffCamera } from "../../tools/help-videos/sample-company";

const card = (page: Page, title: string) => page.getByText(title, { exact: true }).first();

defineVideo({
  id: "1.3-project-overview",
  title: "The project Overview - one project at a glance",

  async setup(page) {
    await fixClockToday(page);
    createRichCompany();
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto("/");
    await page.getByRole("link", { name: RICH.building.name }).click();
    await expect(page.getByText("Physical S-curve", { exact: true })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Status and projected finish"),
    step("The Overview shows one project on one page. It opens when you pick a project, or click its card on the Portfolio.", async ({ page }) => {
      await point(page.getByRole("heading", { name: RICH.building.name }));
    }),
    step("Project status sums it up. Progress is the work done, weighted by value, next to what the baseline plans by today.", async ({ page }) => {
      await point(page.getByText("Progress", { exact: true }).last());
    }),
    step("Projected finish is when the work will end at the site's real pace. Below it, you see the planned finish.", async ({ page }) => {
      await point(page.getByText("Projected finish", { exact: true }));
    }),
    step("The period card shows the month under review: what was achieved against its target, and how many items fell behind.", async ({ page }) => {
      await point(page.getByText(/^Period: /).first());
    }),
    step("My tasks lists what waits for you on this project, such as approvals.", async ({ page }) => {
      await point(card(page, "My tasks"));
    }),

    chapter("Milestones and hindrances"),
    step("Milestones are the key dates of the schedule. Each one says if it was reached, or how late it is projected.", async ({ page }) => {
      await scrollTo(card(page, "Milestones"));
      await point(card(page, "Milestones"));
    }),
    step("Hindrances are problems that hold the work up, such as a broken crane, with who handles them and by when.", async ({ page }) => {
      await point(card(page, "Hindrances"));
    }),

    chapter("Floors by tower"),
    step(
      "Floors by tower shows every floor, coloured by its progress. The darker the floor, the more work is done.",
      async ({ page }) => {
        // The middle of the floor grid in the middle of the screen: the heading, every floor and the legend show.
        await scrollTo(page.getByText("Floor 6", { exact: true }).first());
        await point(card(page, "Floors by tower"));
      },
      { poster: true },
    ),
    step("A yellow border means the floor is more than 5 percentage points behind plan. A small A I badge means the site and the camera A I disagree.", async ({ page }) => {
      await point(page.getByText("More than 5 pts behind plan", { exact: true }));
    }),
    step("Click a tower to see it in 3D. Beside it, the site map shows the boundary and the photos from the site cameras.", async ({ page }) => {
      await point(card(page, "Site"));
    }),

    chapter("The S-curve"),
    step("The S-curve is the line of planned and achieved progress over time.", async ({ page }) => {
      await scrollTo(page.getByText("Physical S-curve", { exact: true }).locator("xpath=ancestor::*[.//canvas][1]//canvas").first());
      await point(page.getByText("Physical S-curve", { exact: true }));
    }),
    step("The bars are the value planned and achieved each month. The dashed line is the plan, and the solid line what you achieved."),
    step("Where the solid line stays below the dashed one, the project is behind. The orange line is the targets you set each month."),

    chapter("Cash flow"),
    step("Cash flow shows the money expected in and out, month by month, from the baseline and from your bills.", async ({ page }) => {
      await scrollTo(page.getByText(/^Still expected from/));
      await point(card(page, "Cash flow"));
    }),
    step("Still expected splits what is to come: certified by the customer, billed, measured but not billed, and only planned.", async ({ page }) => {
      await point(page.getByText(/^Still expected from/));
    }),
    step("Switch to quarterly or yearly totals here. Cash forecast lines opens each expected payment.", async ({ page }) => {
      await page.getByRole("tab", { name: "Quarterly" }).click();
      await point(page.getByRole("link", { name: /Cash forecast lines/ }));
    }),
    step("And when something is missing from a project, such as its customer or BOQ, a setup list at the top links you to fix it."),
  ],
});
