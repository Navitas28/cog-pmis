/**
 * Help video 3.9, "Project settings - the rules of one project" (docs/video-series.md, section 4). No walkthrough
 * step covers this page in full (section 9, "Gaps"); the narration is read from the screen, and the customer part
 * follows walkthrough step 19, action 6 (docs/guides/walkthrough/19-project-setup-and-data-gaps.md). Starts from B6
 * (tools/help-videos/states.ts); the project's own review period and delayed threshold are set and saved on screen.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { buildState, fixClock } from "../../tools/help-videos/states";

/** One setting's row on the page, by its label. */
const setting = (page: Page, label: string) => page.getByRole("group", { name: label, exact: true });
const useCompany = (page: Page, label: string) => setting(page, label).getByRole("checkbox", { name: /^Use the company setting/ });

defineVideo({
  id: "3.9-project-settings",
  title: "Project settings - the rules of one project",

  async setup(page) {
    await fixClock(page);
    const id = await buildState("B6");
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto(`/projects/${id}`);
    await expect(page.getByRole("link", { name: "Project settings" })).toBeVisible();
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Company default or project's own"),
    step("Your director sets the rules for the whole company, in Company settings. Each project follows them, unless you give it rules of its own."),
    step("In your project, click Project settings.", async ({ page }) => {
      await page.getByRole("link", { name: "Project settings" }).click();
      await expect(setting(page, "Period")).toBeVisible();
    }),
    step("Every setting has a tag. Company setting means this project follows the company's value, shown beside the tick: Use the company setting.", async ({ page }) => {
      await scrollTo(setting(page, "Period"));
      await point(setting(page, "Period").getByText("Company setting", { exact: true }));
    }),

    chapter("Review period and close day"),
    step("The period is how often progress is reviewed against its targets. The company reviews monthly, on the last day of the month.", async ({ page }) => {
      await point(useCompany(page, "Period"));
    }),
    step(
      "This project is reviewed every week. Clear the tick, click Weekly, and choose the close day, Saturday.",
      async ({ page }) => {
        await useCompany(page, "Period").uncheck();
        await setting(page, "Period").getByRole("tab", { name: "Weekly" }).click();
        const day = setting(page, "Period").getByRole("combobox", { name: "Close day" });
        await day.hover();
        await day.selectOption({ label: "Saturday" });
      },
      { poster: true },
    ),
    step("The tag now reads Set here. The new period starts with the next one opened; periods already open keep their dates.", async ({ page }) => {
      await point(setting(page, "Period").getByText("Set here", { exact: true }));
    }),

    step("Below it, Behind target says when an item is behind its target for the period: by default, when it falls short by more than 10 percent.", async ({ page }) => {
      await point(setting(page, "Behind target").getByText("Behind target", { exact: true }));
    }),

    chapter("Thresholds"),
    step("Project status decides when the project is called delayed or critical, on the Portfolio and in reports.", async ({ page }) => {
      await scrollTo(setting(page, "Delayed"));
      await point(page.getByText("How far achieved progress may trail planned progress to date."));
    }),
    step("Delayed means achieved progress trails the plan by more than 5 percentage points. For example, 40 percent done against 45 percent planned is 5 points behind.", async ({ page }) => {
      await point(setting(page, "Delayed").getByText("points", { exact: true }));
    }),
    step("This contract has a tight finish, so it is called delayed at 3 points. Clear the tick, and type 3.", async ({ page }) => {
      await useCompany(page, "Delayed").uncheck();
      const pts = setting(page, "Delayed").getByRole("spinbutton");
      await pts.fill("");
      await pts.pressSequentially("3", { delay: 55 });
    }),
    step("Critical stays with the company setting, 15 points. Click Save settings.", async ({ page }) => {
      await point(setting(page, "Critical").getByText("points", { exact: true }));
      await page.getByRole("button", { name: "Save settings" }).click();
      await expect(page.getByRole("button", { name: "Save settings" })).toBeDisabled();
    }),

    chapter("Customer"),
    step("At the top, the Customer card shows who the contract is with. Running bills go to them.", async ({ page }) => {
      const card = page.getByText("Who the contract is with: running bills go to them.");
      await scrollTo(card);
      await point(card);
    }),
    step("If you skipped the customer when you created the project, choose it here and click Save. It can change until the first running bill goes out.", async ({ page }) => {
      await point(page.getByText("Can change until the first running bill goes out."));
    }),
  ],
});
