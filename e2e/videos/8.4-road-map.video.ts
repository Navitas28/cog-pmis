/**
 * Help video 8.4, "Import the alignment and read the road map" (docs/video-series.md, section 4), from walkthrough
 * step 16 (docs/guides/walkthrough/16-road-project.md), actions 8 and 9. Customer-worded narration; the guide stays
 * tester-worded. Starts on R2p (tools/help-videos/states-import.ts): the WMM of video 8.3 reported over a few ranges.
 * The alignment is the road centreline sample under this road's name; the map tiles load from the internet.
 */
import { expect, type Page } from "@playwright/test";
import { chapter, defineVideo, point, scrollTo, step } from "../../tools/help-videos/recorder";
import { PEOPLE, signInOffCamera } from "../../tools/help-videos/sample-company";
import { fixClock } from "../../tools/help-videos/states";
import { buildRoadState, roadAlignmentFile } from "../../tools/help-videos/states-import";

const roadMap = (page: Page) => page.locator(".pmis-map").filter({ has: page.getByRole("region", { name: "Road map" }) });

/** A point of the road on the map, relative to the map's canvas, with its chainage in metres. */
interface RoadPoint {
  x: number;
  y: number;
  chainage: number;
}

/**
 * Finds points on the road's centreline, a few per screen row, without moving the visible pointer: the search sends
 * the map synthetic pointer moves and reads its chainage readout, then the real pointer goes straight to the point
 * chosen, as a person's would. Runs in the page, so the map's readout flickers for a moment only.
 */
async function roadPoints(page: Page): Promise<RoadPoint[]> {
  return roadMap(page).evaluate(async (el) => {
    const canvas = el.querySelector("canvas")!;
    const rect = canvas.getBoundingClientRect();
    const read = async (x: number, y: number) => {
      canvas.dispatchEvent(new MouseEvent("mousemove", { clientX: rect.left + x, clientY: rect.top + y, bubbles: true }));
      await new Promise((r) => setTimeout(r, 0));
      const text = el.querySelector('[role="status"][aria-label="Chainage"]')?.textContent ?? "";
      const m = /(\d+)\+(\d{3}) · (?:(\d+) m|on the centreline)/.exec(text);
      return m ? { chainage: Number(m[1]) * 1000 + Number(m[2]), offset: m[3] ? Number(m[3]) : 0 } : null;
    };
    const points: { x: number; y: number; chainage: number }[] = [];
    for (let y = rect.height * 0.12; y < rect.height * 0.9; y += rect.height * 0.025) {
      let best: { x: number; offset: number; chainage: number } | null = null;
      for (let x = rect.width * 0.1; x < rect.width * 0.9; x += 12) {
        const r = await read(x, y);
        if (r && (!best || r.offset < best.offset)) best = { x, ...r };
      }
      if (!best) continue;
      for (let x = best.x - 12; x <= best.x + 12; x += 1) {
        const r = await read(x, y);
        if (r && r.offset < best.offset) best = { x, ...r };
      }
      points.push({ x: Math.round(best.x), y: Math.round(y), chainage: best.chainage });
    }
    canvas.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
    return points;
  });
}

/** Moves the visible pointer to a road point whose chainage lies between `from` and `to` metres; returns it on the page. */
async function goToRoad(page: Page, points: RoadPoint[], from: number, to: number) {
  const target = (from + to) / 2;
  const p = points.filter((q) => q.chainage >= from && q.chainage <= to).sort((a, b) => Math.abs(a.chainage - target) - Math.abs(b.chainage - target))[0];
  if (!p) throw new Error(`No point of the road between chainage ${from} and ${to} m: ${JSON.stringify(points)}`);
  const box = (await roadMap(page).locator("canvas").boundingBox())!;
  const at = { x: box.x + p.x, y: box.y + p.y };
  await page.mouse.move(at.x, at.y, { steps: 25 });
  await expect(roadMap(page).getByRole("status", { name: "Chainage" })).toBeVisible();
  return at;
}

let road: RoadPoint[] = [];

defineVideo({
  id: "8.4-road-map",
  title: "Import the alignment and read the road map",

  async setup(page) {
    await fixClock(page);
    const id = await buildRoadState("R2p");
    await signInOffCamera(page, PEOPLE.projectManager);
    await page.goto(`/projects/${id}`);
    await expect(page.getByText("No alignment yet")).toBeVisible();
    await page.mouse.move(683, 420);
  },

  script: [
    chapter("Import the alignment"),
    step("The alignment is your road's centre line on the map. Once it is in, chainage and progress are drawn along it."),
    step("On the Overview, the Map card has no alignment yet. Click Import alignment.", async ({ page }) => {
      await page.getByText("No alignment yet").scrollIntoViewIfNeeded();
      await page.getByRole("button", { name: "Import alignment" }).click();
      await expect(page.getByRole("dialog").getByText("Choose a file")).toBeVisible();
    }),
    step("Click Choose a file, and pick your alignment. KML, GPX and GeoJSON lines work, for example from Google Earth or a survey.", async ({ page }) => {
      const file = await roadAlignmentFile();
      const chooser = page.waitForEvent("filechooser");
      await page.getByRole("dialog").getByText("Choose a file").click();
      await (await chooser).setFiles(file);
      await expect(page.getByRole("dialog").getByLabel("Line")).toBeVisible();
    }),
    step("This file holds two lines. The centreline is chosen, because its length is closest to the road's 10 kilometres.", async ({ page }) => {
      await point(page.getByRole("dialog").getByLabel("Line"));
    }),
    step("Check the start and the end on the preview. This line was drawn from the far end, so click Reverse direction.", async ({ page }) => {
      const dialog = page.getByRole("dialog");
      await expect(dialog.locator(".pmis-map")).toHaveAttribute("data-ready", "true", { timeout: 20_000 });
      await dialog.getByRole("button", { name: "Reverse direction" }).click();
      await expect(dialog.getByRole("button", { name: "Direction reversed" })).toBeVisible();
    }),
    step("Click Save alignment.", async ({ page }) => {
      await page.getByRole("dialog").getByRole("button", { name: "Save alignment" }).click();
      await expect(page.getByText(/^Alignment saved: 10\.\d+ km$/)).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }),

    chapter("Kilometre posts"),
    step(
      "The road is now on the map, drawn from its start at kilometre 0 to its end, with a post at every kilometre.",
      async ({ page }) => {
        const map = roadMap(page);
        await expect(map).toHaveAttribute("data-ready", "true", { timeout: 20_000 });
        await scrollTo(map);
        road = await roadPoints(page);
      },
      { poster: true },
    ),
    step("Point at the road to read the chainage at any place, and how far you are from the centre line.", async ({ page }) => {
      await goToRoad(page, road, 4000, 6000);
    }),

    chapter("Layers on the map"),
    step("Each layer of work has its own tab above the map, with how much of it is done. Here, the WMM is 21 percent done.", async ({ page }) => {
      await point(page.getByRole("tab", { name: /^WMM/ }));
    }),
    step("Done ranges are drawn along the road. The left and the right side are drawn apart, so a range done on one side shows on that side only.", async ({ page }) => {
      await point(page.getByText("Done (left and right side drawn apart)"));
    }),
    step("Layers, at the top right of the map, turns the progress, photos, camera observations and kilometre posts on or off.", async ({ page }) => {
      await point(roadMap(page).getByRole("button", { name: "Layers" }));
    }),

    chapter("Click a stretch"),
    step("Click a coloured stretch. You see the item, the stretch and its layer, the range, and how much is done.", async ({ page }) => {
      await roadMap(page).scrollIntoViewIfNeeded();
      const at = await goToRoad(page, road, 2000, 3000);
      await page.mouse.click(at.x, at.y);
      await expect(page.locator(".maplibregl-popup")).toContainText("Done");
    }),
    step("Your directors see the same map on the project Overview, so everyone reads progress the same way, along the road."),
  ],
});
