/**
 * Help video 3.2, "Build the location tree - site, building, towers and floors" (docs/video-series.md, section 4),
 * from walkthrough step 04 (docs/guides/walkthrough/04-locations.md). Customer-worded narration; the guide stays
 * tester-worded. Starts from B0, the empty project of video 3.1, and ends on B1 (tools/help-videos/states.ts).
 * Rename and delete are shown on a floor made for the purpose, so the tree ends as B1.
 */
import { expect, type Locator, type Page } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { buildState, fixClock } from "../../tools/help-videos/states";

async function type(field: Locator, text: string) {
  await field.click();
  await field.pressSequentially(text, { delay: 55 });
}

const row = (page: Page, name: string) => page.getByRole("group", { name, exact: true });

/** Hovers a row of the tree and clicks one of its actions. */
async function rowAction(page: Page, name: string, action: "Add inside" | "Duplicate" | "Rename" | "Delete") {
  await row(page, name).hover({ position: { x: 300, y: 18 } });
  await row(page, name).getByRole("button", { name: action }).click();
}

/** Types a name into the open dialog and clicks Add. */
async function addNamed(page: Page, name: string) {
  const dialog = page.getByRole("dialog");
  await type(dialog.getByLabel("Name"), name);
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(row(page, name)).toBeVisible();
}

defineVideo({
  id: "3.2-location-tree",
  title: "Build the location tree",

  async setup(page) {
    await fixClock(page);
    const id = await buildState("B0");
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto(`/projects/${id}`);
    await expect(page.getByRole("link", { name: "Locations", exact: true })).toBeVisible();
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Add the site"),
    step("Locations are where the work happens: the site, each building, tower and floor. Your BOQ quantities, progress and money are all kept by location."),
    step("In your project, click Locations in the project menu.", async ({ page }) => {
      await page.getByRole("link", { name: "Locations", exact: true }).click();
      await expect(page.getByText("No locations yet")).toBeVisible();
    }),
    step("You build the locations as a tree. Start with the site. Click Add site, type its name, and click Add.", async ({ page }) => {
      await page.getByRole("button", { name: "Add site" }).first().click();
      await addNamed(page, "Main site");
    }),

    chapter("Building and tower"),
    step("Now add what sits inside the site. Point at its row, and click the plus button, Add inside.", async ({ page }) => {
      await rowAction(page, "Main site", "Add inside");
      await expect(page.getByRole("dialog")).toBeVisible();
    }),
    step("Inside a site goes a building. Name it, and click Add.", async ({ page }) => {
      await addNamed(page, "Block A");
    }),
    step("A building can have towers, or floors directly. This one has a tower. Under Type, choose Tower, name it, and click Add.", async ({ page }) => {
      await rowAction(page, "Block A", "Add inside");
      const type = page.getByRole("dialog").getByRole("combobox", { name: "Type", exact: true });
      await type.hover();
      await type.selectOption({ label: "Tower" });
      await addNamed(page, "Tower 1");
    }),

    chapter("The first floor"),
    step("Inside the tower, add the first floor the same way. Most of your work will be reported floor by floor.", async ({ page }) => {
      await rowAction(page, "Tower 1", "Add inside");
      await addNamed(page, "Floor 1");
    }),
    step(
      "Each location gets a code of its own. The code never changes, even when you rename the location, so your imports and exports keep matching.",
      async ({ page }) => {
        await point(row(page, "Floor 1").getByText("S1-B1-T1-F1", { exact: true }));
      },
    ),

    chapter("Duplicate floors"),
    step("Most towers have typical floors. You do not add them one by one. Point at Floor 1, and click Duplicate, the button with two sheets.", async ({ page }) => {
      await rowAction(page, "Floor 1", "Duplicate");
      await expect(page.getByRole("dialog")).toContainText("Duplicate Floor 1");
    }),
    step("Type how many copies you need. This tower has five floors, so four copies. Click Create copies.", async ({ page }) => {
      const copies = page.getByRole("dialog").getByLabel("Number of copies");
      await copies.fill("");
      await copies.pressSequentially("4", { delay: 55 });
      await page.getByRole("dialog").getByRole("button", { name: "Create copies" }).click();
      await expect(row(page, "Floor 5")).toBeVisible();
    }),
    step(
      "Floor 2 to Floor 5 are made, and the names carry on the numbering. A floor with units or zones inside is copied with everything in it.",
      async ({ page }) => {
        await point(row(page, "Floor 5").getByText("S1-B1-T1-F5", { exact: true }));
      },
      { poster: true },
    ),
    step("The tiles count your tree: one site, one building, one tower and five floors.", async ({ page }) => {
      await point(page.getByText("Floors", { exact: true }).first());
    }),

    chapter("Rename and delete"),
    step("Made one too many? Point at the row and click Delete, the bin. You can delete a location until BOQ quantities are placed on it.", async ({ page }) => {
      // A spare floor, made for this chapter and removed in it, so the tree ends as it should.
      await rowAction(page, "Floor 5", "Duplicate");
      await page.getByRole("dialog").getByRole("button", { name: "Create copies" }).click();
      await expect(row(page, "Floor 6")).toBeVisible();
      await scrollTo(row(page, "Floor 6"));
      await rowAction(page, "Floor 6", "Delete");
      await expect(page.getByRole("dialog")).toContainText("Delete Floor 6?");
    }),
    step("Click Delete to confirm.", async ({ page }) => {
      await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
      await expect(row(page, "Floor 6")).toHaveCount(0);
    }),
    step("To change a name, click Rename, the pencil. Only the name changes; the code stays.", async ({ page }) => {
      await row(page, "Block A").hover({ position: { x: 300, y: 18 } });
      await point(row(page, "Block A").getByRole("button", { name: "Rename" }));
    }),
    step("The amber note says these locations have no work placed on them yet. That comes after the BOQ is in.", async ({ page }) => {
      await point(page.getByText(/locations have no allocations/).first());
    }),
  ],
});
