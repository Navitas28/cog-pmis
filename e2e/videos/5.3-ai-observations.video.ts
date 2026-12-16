/**
 * Help video 5.3, "AI observations - accept or reject what the camera saw" (docs/video-series.md, section 4), from
 * walkthrough step 09, actions 8 to 10, and the demo script, section 4. Recorded at phone width. On start state B7
 * three observations are waiting: a camera AI system sent them through the public API with an API key, off camera,
 * as a real camera system does (states.ts), never through the demo company's "Simulate Photon" button. The site
 * engineer accepts the slab estimate and rejects the blockwork one with a reason.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { buildState, fixClock } from "../../tools/help-videos/states";

const observation = (page: Page, name: string) => page.getByRole("listitem", { name, exact: true });
const slab = (page: Page) => observation(page, "2.2 at Floor 1");
const blockwork = (page: Page) => observation(page, "3.1 at Floor 1");

defineVideo({
  id: "5.3-ai-observations",
  title: "AI observations - accept or reject what the camera saw",
  phone: true,

  async setup(page) {
    await fixClock(page);
    const id = await buildState("B7");
    await signInOffCamera(page, PEOPLE.siteEngineer);
    await page.goto(`/projects/${id}/observations`);
    await expect(page.getByText("Low confidence", { exact: true }).first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.mouse.move(300, 600);
  },

  script: [
    chapter("What Photon sends"),
    step("This video is for site engineers and project managers. A camera A I system, such as Photon, looks at photos of the site and estimates how much work is done."),
    step("Each estimate arrives here, in A I observations, as an observation. Nothing changes your progress until a person accepts it.", async ({ page }) => {
      await point(page.getByRole("heading", { name: "AI observations", exact: true }));
    }),
    step("Open counts the observations waiting for a decision.", async ({ page }) => {
      await point(page.getByText("Open", { exact: true }).first());
    }),
    step("Low confidence counts those the A I is not sure of. They wait in the queue, but are not shown as estimates.", async ({ page }) => {
      await point(page.getByText("Low confidence", { exact: true }).first());
    }),

    chapter("The review queue"),
    step("Scroll down to the Review queue. Each observation names the work, the location, and the camera that saw it.", async ({ page }) => {
      await scrollTo(slab(page));
      await point(slab(page).getByText(/^2\.2 /).first());
    }),
    step(
      "Confidence says how sure the A I is. Reported is what the site reported, and A I is the camera's estimate.",
      async ({ page }) => {
        await point(slab(page).getByText("AI", { exact: true }));
      },
      { poster: true },
    ),

    chapter("Reported against AI"),
    step("Above the queue, Reported versus A I estimate compares the two by location, weighted by value.", async ({ page }) => {
      await scrollTo(page.getByRole("heading", { name: "Reported vs AI estimate" }));
      await point(page.getByRole("heading", { name: "Reported vs AI estimate" }));
    }),
    step("Where they differ by 10 percentage points or more, the location is flagged for a check on site, whichever way they differ."),

    chapter("Accept"),
    step("The camera sees the Floor 1 slab further on than you reported. You check on site, and it is right. Tap Accept.", async ({ page }) => {
      await scrollTo(slab(page));
      await slab(page).getByRole("button", { name: "Accept" }).click();
      await expect(page.getByRole("dialog", { name: /^Accept / })).toBeVisible();
    }),
    step("The dialog says how progress will move. Accepting adds a new progress entry, marked A I accepted.", async ({ page }) => {
      await point(page.getByRole("dialog", { name: /^Accept / }).getByText(/^Progress moves from/));
    }),
    step("Tap Accept and record progress.", async ({ page }) => {
      await page.getByRole("button", { name: "Accept and record progress" }).click();
      await expect(page.getByRole("dialog", { name: /^Accept / })).toBeHidden();
    }),

    chapter("Reject with a reason"),
    step("For the blockwork, the camera counted blocks stacked on the floor as built walls. Tap Reject.", async ({ page }) => {
      await scrollTo(blockwork(page));
      await blockwork(page).getByRole("button", { name: "Reject" }).click();
      await expect(page.getByRole("dialog", { name: /^Reject / })).toBeVisible();
    }),
    step("Write the reason. It goes back to the camera system as feedback, so it learns.", async ({ page }) => {
      const reason = page.getByRole("dialog", { name: /^Reject / }).getByLabel("Reason");
      await reason.click();
      await reason.pressSequentially("Blocks stacked on the floor, walls not built yet", { delay: 25 });
    }),
    step("Tap Reject. Progress stays as the site reported it.", async ({ page }) => {
      await page.getByRole("dialog", { name: /^Reject / }).getByRole("button", { name: "Reject", exact: true }).click();
      await expect(page.getByRole("dialog", { name: /^Reject / })).toBeHidden();
    }),
    step("Decided observations move to Reviewed, with who decided and why.", async ({ page }) => {
      await page.getByRole("tab", { name: /^Reviewed/ }).click();
      await expect(page.getByText(/^Rejected by /)).toBeVisible();
      await point(page.getByText(/^Rejected by /));
    }),
  ],
});
