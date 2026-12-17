/**
 * Help video 8.3, "Record road progress over a chainage range" (docs/video-series.md, section 4), from walkthrough
 * step 16 (docs/guides/walkthrough/16-road-project.md), action 7. Customer-worded narration; the guide stays
 * tester-worded. Starts on R2 (tools/help-videos/states-import.ts): the WMM of video 8.2 spread over the stretches.
 */
import { expect, type Locator, type Page } from "@playwright/test";
import { chapter, defineVideo, point, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { fixClock } from "../../tools/help-videos/states";
import { buildRoadState } from "../../tools/help-videos/states-import";

const drawer = (page: Page) => page.getByRole("dialog");
/** The Work list: its label also matches "Date of work", so it is found by its WMM option. */
const work = (page: Page) => drawer(page).getByRole("combobox").filter({ has: page.locator("option", { hasText: "WMM: B2" }) });

/** Types into a field the way a person does, a key at a time, replacing what is there. */
async function type(field: Locator, text: string) {
  await field.click();
  await field.fill("");
  await field.pressSequentially(text, { delay: 55 });
}

async function choose(select: Locator, label: string | RegExp) {
  await select.hover();
  const option = select.locator("option").filter({ hasText: label }).first();
  await select.selectOption((await option.getAttribute("value"))!);
}

/** Opens the drawer and fills the range of the WMM, without saving; quicker than typing, for a range seen before. */
async function range(page: Page, from: string, to: string, side: string) {
  if (!(await drawer(page).isVisible())) {
    await page.getByRole("button", { name: "Record progress update" }).first().click();
    await expect(work(page)).toBeVisible();
  }
  await choose(work(page), "WMM: B2");
  await drawer(page).getByLabel("From chainage").fill(from);
  await drawer(page).getByLabel("To chainage").fill(to);
  await choose(drawer(page).getByLabel("Side"), side);
}

defineVideo({
  id: "8.3-road-progress",
  title: "Record road progress over a chainage range",

  async setup(page) {
    await fixClock(page);
    const id = await buildRoadState("R2");
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto(`/projects/${id}/progress`);
    await expect(page.getByRole("button", { name: "Record progress update" }).first()).toBeVisible();
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("From and to chainage"),
    step("On a road, you report work done over a range of chainage, for one layer and one side of the road."),
    step("On Progress, click Record progress update. The drawer opens on Chainage range.", async ({ page }) => {
      await page.getByRole("button", { name: "Record progress update" }).first().click();
      await expect(work(page)).toBeVisible();
    }),
    step("Under Work, choose the WMM. Only work spread along the chainage is offered here.", async ({ page }) => {
      await choose(work(page), "WMM: B2");
    }),
    step("Type the range: from 0+000 to 1+000, the first kilometre. Type the chainage as it is written, with the plus sign.", async ({ page }) => {
      await type(drawer(page).getByLabel("From chainage"), "0+000");
      await type(drawer(page).getByLabel("To chainage"), "1+000");
    }),

    chapter("Left, right or both sides"),
    step("Choose the side. LHS is the left side of the road, and RHS the right. Choose LHS, keep Change as Done, and click Save.", async ({ page }) => {
      await choose(drawer(page).getByLabel("Side"), "LHS");
      await drawer(page).getByRole("button", { name: "Save" }).click();
      await expect(page.getByText(/saved: 1 entry/)).toBeVisible();
    }),
    step(
      "The left side of the first kilometre is done. One side counts as half of the work over that range.",
      async ({ page }) => {
        await point(page.getByText(/0\+000 to 1\+000 LHS/).first());
      },
      { poster: true },
    ),
    step("Open the drawer again, and record the right side the same way: the same range, with RHS. Click Save. Both sides of the first kilometre are now done.", async ({ page }) => {
      await range(page, "0+000", "1+000", "RHS");
      await drawer(page).getByRole("button", { name: "Save" }).click();
      await expect(page.getByText(/saved: 1 entry/).last()).toBeVisible();
    }),

    chapter("Reported twice counts once"),
    step("Now someone reports the same kilometre again, this time for both sides, and clicks Save. This happens when two people report the same work.", async ({ page }) => {
      await range(page, "0+000", "1+000", "Both sides");
      await drawer(page).getByRole("button", { name: "Save" }).click();
      await expect(page.getByText("This range is already reported as done")).toBeVisible();
    }),
    step("It is refused: the range is already reported as done. A stretch reported twice never counts twice.", async ({ page }) => {
      await point(page.getByText("This range is already reported as done"));
    }),

    chapter("A correction with a reason"),
    step("Say the density test failed from 0+500 to 1+000. Change the range, and set Change to Remove, a correction.", async ({ page }) => {
      await type(drawer(page).getByLabel("From chainage"), "0+500");
      await choose(drawer(page).getByLabel("Change"), "Remove (correction)");
    }),
    step("A correction needs a reason, so everyone can see why the work was taken out. Type it, and click Save.", async ({ page }) => {
      await type(drawer(page).getByLabel(/Reason for the correction/), "Failed density test");
      await drawer(page).getByRole("button", { name: "Save" }).click();
      await expect(page.getByText("Range correction").first()).toBeVisible();
    }),
    step("Nothing is overwritten. Latest updates keeps every entry, and the removal carries the badge Range correction, with its reason.", async ({ page }) => {
      await point(page.getByText("Range correction").first());
    }),
    step("Next, put the road on the map, to see this progress along it, in video 8.4."),
  ],
});
