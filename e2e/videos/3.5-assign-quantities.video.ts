/**
 * Help video 3.5, "Assign BOQ quantities to floors and towers" (docs/video-series.md, section 4), from walkthrough
 * step 06 (docs/guides/walkthrough/06-assign-quantities.md). Customer-worded narration; the guide stays tester-worded.
 * Starts from B2c (B2 with categories) and ends on B3 (tools/help-videos/states.ts). Three items are assigned on screen;
 * the items that repeat what was just shown are assigned through the API in the same step, and the grid reloads.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { buildState, fixClock } from "../../tools/help-videos/states";

let projectId = "";
/** BOQ items by code, read off camera: the grid's rows are found by id. */
const items = new Map<string, { id: string; quantity: string }>();
const cell = (page: Page, code: string, column: string) => page.locator(`.ag-row[row-id="${items.get(code)!.id}"] [col-id="${column}"]`);
const drawer = (page: Page) => page.getByRole("dialog");

/** Assigns items the way the drawer does, then reloads the grid. */
async function assignQuietly(page: Page, codes: string[], how: "floors" | "building") {
  const nodes = (await (await page.request.get(`/api/v1/projects/${projectId}/locations`)).json()) as { id: string; name: string }[];
  const at = (name: string) => nodes.find((n) => n.name === name)!.id;
  for (const code of codes) {
    const item = items.get(code)!;
    const res =
      how === "floors"
        ? await page.request.post(`/api/v1/projects/${projectId}/allocations/distribute`, { data: { boqItemId: item.id, parentNodeId: at("Tower 1"), nodeType: "floor" } })
        : await page.request.post(`/api/v1/projects/${projectId}/allocations`, { data: { boqItemId: item.id, locationNodeId: at("Block A"), quantity: Number(item.quantity) } });
    expect(res.ok(), await res.text()).toBe(true);
  }
  await page.reload();
  await expect(cell(page, codes.at(-1)!, "assigned")).toContainText("100%");
}

/** Opens the drawer of an item from its bar in the "Assigned to locations" column. */
async function openItem(page: Page, code: string) {
  await cell(page, code, "assigned").getByRole("button").click();
  await expect(drawer(page).getByText("Assign the quantity to locations")).toBeVisible();
}

async function spreadOverFloors(page: Page) {
  const under = drawer(page).getByLabel("Under");
  await under.hover();
  await under.selectOption({ label: "Tower 1" });
  const every = drawer(page).getByLabel("Spread over every");
  await every.hover();
  await every.selectOption({ label: "Floor" });
}

defineVideo({
  id: "3.5-assign-quantities",
  title: "Assign BOQ quantities to floors and towers",

  async setup(page) {
    await fixClock(page);
    projectId = await buildState("B2c");
    await signInOffCamera(page, PEOPLE.projectManager);
    const rows = (await (await page.request.get(`/api/v1/projects/${projectId}/boq`)).json()) as { id: string; code: string; quantity: string }[];
    for (const r of rows) items.set(r.code, r);
    await page.goto(`/projects/${projectId}/boq`);
    await expect(cell(page, "2.2", "assigned")).toBeVisible();
    await page.mouse.move(683, 600);
  },

  script: [
    chapter("Why assign"),
    step("Your BOQ says how much of each item you will build. Now you say where: on which tower, and on which floor."),
    step("Placing part of an item's quantity at a location is called an allocation. Your site reports progress against it, and the item's value follows it.", async ({ page }) => {
      await point(page.getByRole("columnheader", { name: "Assigned to locations" }));
    }),

    chapter("Spread over many"),
    step("Start with the RCC item. Click its bar, at 0 percent, in the Assigned to locations column.", async ({ page }) => {
      await openItem(page, "2.2");
    }),
    step("The box shows how much is assigned so far, and how much is still to assign.", async ({ page }) => {
      await point(drawer(page).getByText(/still to assign$/));
    }),
    step("The RCC is cast floor by floor, so leave Spread over many chosen. Under, choose Tower 1. Spread over every, choose Floor.", async ({ page }) => {
      await spreadOverFloors(page);
    }),
    step(
      "Click Spread. The quantity is split equally over the five floors of the tower, and the box reads Fully assigned.",
      async ({ page }) => {
        await drawer(page).getByRole("button", { name: /^Spread \d/ }).click();
        await expect(drawer(page).getByText("Fully assigned")).toBeVisible();
        await point(drawer(page).getByText("Current assignments"));
      },
      { poster: true },
    ),
    step("Close the drawer, and do the same for the reinforcement steel. Open its drawer, choose Tower 1 and Floor again, and click Spread.", async ({ page }) => {
      await drawer(page).getByRole("button", { name: "Close" }).click();
      await openItem(page, "2.3");
      await spreadOverFloors(page);
      await drawer(page).getByRole("button", { name: /^Spread \d/ }).click();
      await expect(drawer(page).getByText("Fully assigned")).toBeVisible();
      await drawer(page).getByRole("button", { name: "Close" }).click();
    }),
    step("The masonry and finishes items are also built on every floor, so they are spread the same way.", async ({ page }) => {
      await assignQuietly(page, ["3.1", "3.2", "4.1", "4.2", "4.3"], "floors");
      await point(cell(page, "4.3", "assigned"));
    }),

    chapter("One location"),
    step("Work below the ground belongs to the whole building, not to a floor. Open the ordinary soil item.", async ({ page }) => {
      await openItem(page, "1.1.a");
    }),
    step("Click One location. Choose Block A, and keep the full quantity. Then click Assign.", async ({ page }) => {
      await drawer(page).getByRole("tab", { name: "One location" }).click();
      const location = drawer(page).getByRole("combobox", { name: "Location", exact: true });
      await location.hover();
      await location.selectOption({ label: "Block A" });
      await point(drawer(page).getByLabel("Quantity"));
      await drawer(page).getByRole("button", { name: "Assign", exact: true }).click();
      await expect(drawer(page).getByText("Fully assigned")).toBeVisible();
    }),
    step("The other earthwork items and the PCC go to Block A in the same way.", async ({ page }) => {
      await drawer(page).getByRole("button", { name: "Close" }).click();
      await assignQuietly(page, ["1.1.b", "1.1.c", "1.2", "2.1"], "building");
      await point(cell(page, "2.1", "assigned"));
    }),

    chapter("Check what is left"),
    step("Every item's bar is now full. Group rows have no bar, because only the items under them are placed.", async ({ page }) => {
      await point(cell(page, "1.1.a", "assigned"));
    }),
    step("The tiles agree: Assigned to locations reads 100 percent, and no items are still to assign.", async ({ page }) => {
      await point(page.getByText("Items still to assign", { exact: true }));
    }),
    step("Assigning is planning, not contract. You can still move work between locations after the BOQ is approved, until progress is reported there."),
  ],
});
