/**
 * Help video 3.7, "Freeze the baseline - delay, slack and the critical path" (docs/video-series.md, section 4), from
 * walkthrough step 07 (docs/guides/walkthrough/07-schedule-import.md), actions 9 and 10. Customer-worded narration;
 * the guide stays tester-worded. Starts from B4 and ends on B5 (tools/help-videos/states.ts). The sample programme
 * starts 8 to 14 days before the recording day, so the excavation is always just late and the rest pushed by it; the
 * narration reads no date and no count of days, since those follow the day of the render.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { buildState, fixClock } from "../../tools/help-videos/states";

const row = (page: Page, name: string) => page.getByRole("row", { name, exact: true });

defineVideo({
  id: "3.7-freeze-baseline",
  title: "Freeze the baseline - delay, slack and the critical path",

  async setup(page) {
    await fixClock(page);
    const id = await buildState("B4");
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto(`/projects/${id}/schedule`);
    await expect(page.getByText("Not frozen", { exact: true })).toBeVisible();
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("What a baseline is"),
    step("A baseline is a frozen copy of your plan. As the work goes on, you compare the site with this copy, to see how far ahead or behind you are."),
    step("Your schedule is imported, but the Baseline tile reads Not frozen, and there is no planned curve yet.", async ({ page }) => {
      await point(page.getByText("Not frozen", { exact: true }));
    }),

    chapter("Freeze it"),
    step("Freeze it once the plan is agreed, usually with the contract. Click Freeze baseline.", async ({ page }) => {
      await page.getByRole("button", { name: "Freeze baseline" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
    }),
    step("Keep the name, Contract baseline, and click Freeze.", async ({ page }) => {
      await point(page.getByRole("dialog").getByLabel("Name"));
      await page.getByRole("dialog").getByRole("button", { name: "Freeze", exact: true }).click();
      await expect(page.getByText(/^Frozen /)).toBeVisible();
    }),
    step("The tile shows the baseline and the day it was frozen. Later changes to the schedule never move it. A new plan becomes a revised baseline, and the old one is kept.", async ({ page }) => {
      await point(page.getByText(/^Frozen /));
    }),

    chapter("The planned S-curve"),
    step(
      "The planned S-curve appears. Each bar is the value of the work planned in one month, from the BOQ work linked to each activity.",
      async ({ page }) => {
        await point(page.getByText("Planned S-curve", { exact: true }));
      },
      { poster: true },
    ),
    step("The line adds the months up, to 100 percent at the planned finish. As your site reports progress, the achieved line is drawn against it.", async ({ page }) => {
      // The chart is drawn on a canvas: the pointer goes to the cumulative line near its end.
      const chart = page.locator("canvas").first();
      const box = (await chart.boundingBox())!;
      await chart.hover({ position: { x: Math.round(box.width * 0.82), y: Math.round(box.height * 0.22) } });
    }),

    chapter("Delay and pushed by"),
    step("Now the activities. The excavation was planned to start before today, and it has not started. So it is projected from today, and it reads days late.", async ({ page }) => {
      await scrollTo(row(page, "Excavation and filling"));
      await point(row(page, "Excavation and filling").getByText(/days? late$/));
    }),
    step("The PCC after it reads Pushed by 1.1. Its delay comes from the excavation before it.", async ({ page }) => {
      await point(row(page, "PCC below footings").getByText(/^Pushed by/));
    }),
    step("Each delay passes down the chain of activities. The Projected finish tile, at the top, shows where it ends: after the baseline finish.", async ({ page }) => {
      const finish = page.getByText(/after the baseline$/);
      await scrollTo(finish);
      await point(finish);
    }),

    chapter("Slack and critical"),
    step("Slack is how many working days an activity can slip before it delays the finish. The excavation still has some slack.", async ({ page }) => {
      await scrollTo(row(page, "Excavation and filling"));
      await point(row(page, "Excavation and filling").getByText(/^Slack /));
    }),
    step("An activity with no slack is critical, and its bar is red. Any slip there delays the whole project.", async ({ page }) => {
      const finishes = row(page, "Floor 1 finishes");
      await scrollTo(finishes);
      await point(finishes.getByText("Critical", { exact: true }));
    }),
    step("Click Critical to see only those activities. They are the ones to watch every week.", async ({ page }) => {
      const tab = page.getByRole("tab", { name: /^Critical \d+$/ });
      await scrollTo(tab);
      await tab.click();
      await expect(page.getByRole("tab", { name: /^Critical \d+$/ })).toHaveAttribute("aria-selected", "true");
    }),
  ],
});
