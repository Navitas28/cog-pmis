import { expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { SpaceModel, SpaceTimeline } from "@pmis/shared";

/**
 * Helpers for the 3D space specs (e2e/space.spec.ts, ADR 0027): terrain tiles served from committed fixtures, waiting
 * for the canvas, and reading the seeded projects through the API the page itself uses.
 */

const TERRAIN = path.join(__dirname, "fixtures", "terrain");
const tile = (name: string) => readFileSync(path.join(TERRAIN, name));
/** The 2 x 2 periodic blocks e2e/fixtures/terrain/generate.mjs writes: tile (x mod 2, y mod 2) joins its neighbours. */
const TERRARIUM = [0, 1].map((x) => [0, 1].map((y) => tile(`terrarium-${x}-${y}.png`)));
const IMAGERY = [0, 1].map((x) => [0, 1].map((y) => tile(`imagery-${x}-${y}.png`)));

/** The elevation tiles (Terrarium, as MapView's terrain) and the satellite imagery the 3D road scene fetches. */
const TERRARIUM_URL = /\/elevation-tiles-prod\/terrarium\/(\d+)\/(\d+)\/(\d+)\.png$/;
const IMAGERY_URL = /server\.arcgisonline\.com\/ArcGIS\/rest\/services\/World_Imagery\/MapServer\/tile\/(\d+)\/(\d+)\/(\d+)$/;

export interface TileRequests {
  terrain: number;
  imagery: number;
}

/**
 * Serves the terrain and imagery tiles from e2e/fixtures/terrain, so the scene never reaches the network: no flaky
 * hosts, no "Failed to load resource" console errors, and the same relief in every screenshot. Returns live counts of
 * the tiles served, so a test can tell the scene asked for them.
 */
export async function serveTerrainFixtures(page: Page): Promise<TileRequests> {
  const served: TileRequests = { terrain: 0, imagery: 0 };
  const headers = { "access-control-allow-origin": "*", "cache-control": "no-store" };
  await page.route(TERRARIUM_URL, (route) => {
    const [, , x, y] = TERRARIUM_URL.exec(route.request().url())!.map(Number);
    served.terrain++;
    return route.fulfill({ status: 200, contentType: "image/png", headers, body: TERRARIUM[x! % 2]![y! % 2]! });
  });
  // Esri's path is z/y/x.
  await page.route(IMAGERY_URL, (route) => {
    const [, , y, x] = IMAGERY_URL.exec(route.request().url())!.map(Number);
    served.imagery++;
    return route.fulfill({ status: 200, contentType: "image/png", headers, body: IMAGERY[x! % 2]![y! % 2]! });
  });
  return served;
}

export const spaceCanvas = (page: Page): Locator => page.getByTestId("space-canvas");

/**
 * Waits for the scene to have drawn its first frame with geometry (`data-ready`), and for a road's terrain to have
 * loaded from the fixtures (`data-terrain` = `ready`, never `failed`). Software WebGL is slow; the wait allows for it.
 */
export async function waitForSpace(page: Page, opts: { terrain?: boolean } = {}) {
  const canvas = spaceCanvas(page);
  await expect(canvas).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
  if (opts.terrain) await expect(canvas).toHaveAttribute("data-terrain", "ready", { timeout: 30_000 });
  return canvas;
}

/** A seeded project's id, found by its code through the projects list the portfolio reads. */
export async function projectId(page: Page, code: string): Promise<string> {
  const r = await page.request.get("/api/v1/projects");
  expect(r.ok(), await r.text()).toBe(true);
  const body = (await r.json()) as { id: string; code: string }[] | { projects: { id: string; code: string }[] };
  const list = Array.isArray(body) ? body : body.projects;
  const p = list.find((x) => x.code === code);
  if (!p) throw new Error(`No project ${code}`);
  return p.id;
}

export async function spaceModel(page: Page, id: string): Promise<SpaceModel> {
  const r = await page.request.get(`/api/v1/projects/${id}/space`);
  expect(r.ok(), await r.text()).toBe(true);
  return (await r.json()) as SpaceModel;
}

export async function spaceTimeline(page: Page, id: string): Promise<SpaceTimeline> {
  const r = await page.request.get(`/api/v1/projects/${id}/space/timeline`);
  expect(r.ok(), await r.text()).toBe(true);
  return (await r.json()) as SpaceTimeline;
}

/** The month end frame before today's month: the frame the seeded range correction shows its gap in. */
export function lastMonthFrame(timeline: SpaceTimeline) {
  const thisMonth = timeline.today.slice(0, 7);
  const before = timeline.frames.filter((f) => f.date.slice(0, 7) < thisMonth);
  const frame = before.at(-1);
  if (!frame) throw new Error("The timeline has no frame before this month");
  return frame;
}

/** The seeded range correction (apps/api/src/db/seed/road.ts): the stretch of a layer taken out last month. */
export interface SeededGap {
  layer: string;
  from: number;
  to: number;
  /** The middle of the stretch, where the section cut opens. */
  chainage: number;
}

/**
 * Finds the seeded range correction through the progress entries (its removal is the road's only "remove" entry), and
 * checks the timeline agrees: last month's frame leaves the stretch uncovered on every lane, today's covers it again.
 */
export async function seededGap(page: Page, id: string, timeline: SpaceTimeline): Promise<SeededGap> {
  const r = await page.request.get(`/api/v1/projects/${id}/progress-entries?limit=500`);
  expect(r.ok(), await r.text()).toBe(true);
  const entries = (await r.json()) as { action: "add" | "remove" | null; layer: string | null; fromChainage: string | null; toChainage: string | null }[];
  const removal = entries.find((e) => e.action === "remove");
  if (!removal?.layer) throw new Error("The seeded range correction is missing");
  const gap = { layer: removal.layer, from: Number(removal.fromChainage), to: Number(removal.toChainage), chainage: Math.round((Number(removal.fromChainage) + Number(removal.toChainage)) / 2) };
  const now = timeline.frames.find((f) => f.date === timeline.today) ?? timeline.frames.at(-1)!;
  const coveredAt = (frame: SpaceTimeline["frames"][number]) => frame.lanes.filter((l) => l.layer === gap.layer).map((l) => l.covered.some(([a, b]) => a <= gap.chainage && gap.chainage < b));
  expect(coveredAt(lastMonthFrame(timeline)), "last month's coverage at the correction").not.toContain(true);
  expect(coveredAt(now), "today's coverage at the correction").not.toContain(false);
  return gap;
}

/** A chainage as the app writes it: 1+250. */
export const chainageText = (m: number) => `${Math.floor(m / 1000)}+${String(Math.round(m % 1000)).padStart(3, "0")}`;
