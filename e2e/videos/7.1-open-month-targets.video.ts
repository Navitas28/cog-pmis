/**
 * Help video 7.1, "Open the month and set targets" (docs/video-series.md, section 4), from walkthrough step 14, actions
 * 1 to 4. The rich sample company's building project has last month open; its project manager closes it off camera
 * (video 7.3 shows the close), so the video opens this month on screen, reads plan, carried-over work, target and
 * achieved, and lowers one target to what the site can do.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { createRichCompany, fixClockToday, PEOPLE, RICH, signInOffCamera } from "../../tools/help-videos/sample-company";

const header = (page: Page, name: string) => page.getByRole("columnheader", { name, exact: true });

defineVideo({
  id: "7.1-open-month-targets",
  title: "Open the month and set targets",

  async setup(page) {
    await fixClockToday(page);
    createRichCompany();
    await signInOffCamera(page, PEOPLE.projectManager);
    const projects = (await (await page.request.get("/api/v1/projects")).json()) as { id: string; name: string }[];
    const id = projects.find((p) => p.name === RICH.building.name)!.id;
    const { periods } = (await (await page.request.get(`/api/v1/projects/${id}/periods`)).json()) as { periods: { id: string; status: string }[] };
    const open = periods.find((p) => p.status === "open");
    if (!open) throw new Error("The rich sample company should have last month open");
    const closed = await page.request.post(`/api/v1/projects/${id}/periods/${open.id}/close`, { data: {} });
    expect(closed.ok(), await closed.text()).toBe(true);
    await page.goto(`/projects/${id}`);
    await expect(page.getByRole("link", { name: "Period reviews", exact: true })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Plan, target and achieved"),
    step("This video is for project managers. Each month you open a period, the review cycle, monthly by default, and commit to targets for it."),
    step("Click Period reviews in the project menu. Last month is closed.", async ({ page }) => {
      await page.getByRole("link", { name: "Period reviews", exact: true }).click();
      await expect(page.getByRole("button", { name: /^Open / })).toBeVisible();
    }),
    step("To start this month, click Open with this month's name.", async ({ page }) => {
      await page.getByRole("button", { name: /^Open / }).click();
      await expect(page.getByRole("heading", { name: /^Plan, target and achieved/ })).toBeVisible();
    }),
    step("The month opens with a target for every item at every location, proposed from the plan.", async ({ page }) => {
      await scrollTo(page.getByRole("heading", { name: /^Plan, target and achieved/ }));
      await point(page.getByRole("heading", { name: /^Plan, target and achieved/ }));
    }),
    step("Plan is what the frozen baseline expects this month. It never changes here.", async ({ page }) => {
      await point(header(page, "Plan"));
    }),
    step(
      "Target is what you commit to. Achieved fills in from the progress updates as the month goes on.",
      async ({ page }) => {
        await point(header(page, "Achieved"));
      },
      { poster: true },
    ),

    chapter("Carried-over work"),
    step("Carried over is work planned before this month and not done. It is added to the target, so work missed last month is not forgotten.", async ({ page }) => {
      await point(header(page, "Carried over"));
    }),
    step("The tiles at the top add it all up, weighted by value: plan, target, and achieved so far.", async ({ page }) => {
      await scrollTo(page.getByText("Achieved", { exact: true }).first());
      await point(page.getByText("Target", { exact: true }).first());
    }),

    chapter("Set a target"),
    step("Adjust a target to what is realistic. Say the painters on Floor 2 can do only part of their work this month. Type the lower figure.", async ({ page }) => {
      const target = page.getByLabel("Target for 5.2 at Floor 2", { exact: true });
      await scrollTo(target);
      const value = Number((await target.inputValue()).replace(/,/g, ""));
      await target.click();
      await target.fill("");
      await target.pressSequentially(String(Math.max(1, Math.floor(value * 0.6))), { delay: 150 });
      // Off the figure just typed.
      await point(header(page, "Target"));
    }),
    step("Click Save 1 target. Undo drops changes you have not saved.", async ({ page }) => {
      await page.getByRole("button", { name: /^Save 1 / }).click();
      await expect(page.getByRole("button", { name: /^Save 1 / })).toBeHidden();
    }),
    step("The plan stays as it was, so you can always compare what you committed to with what was planned."),
    step("As the month goes on, items that fall behind target are flagged. Video 7.2 shows what to do with them."),
  ],
});
