/**
 * Helpers for the help videos of the 3D view (playlist 9, docs/video-series.md, section 4; ADR 0027), on the rich
 * sample company of sample-company.ts:
 *
 * - `spaceBrowser()`: the recording's Chrome may draw WebGL in software where the machine has no graphics chip (a
 *   build runner), and draws with the chip where there is one, which keeps the camera moves smooth.
 * - `withoutShapes(code)`: start state T0, the building project with its towers, floors, work and history, but no 3D
 *   shapes yet, so the setup card opens by itself.
 * - `waitForScene(page)` and `sceneAtRest(page)`: wait for the scene's first frame and for the camera to settle.
 *
 * Nothing here changes the app, the seed or the end-to-end tests.
 */
import { expect, type Locator, type Page, test } from "@playwright/test";
import { Client } from "pg";
import { SCALE } from "./recorder";
import { COMPANY } from "./sample-people";

/**
 * Chrome for the 3D view: the recording's own flags, plus leave to fall back to software WebGL (SwiftShader) where
 * there is no graphics chip. Call at the top of a video script: launch options are per browser, so the video gets a
 * browser of its own.
 */
export function spaceBrowser() {
  test.use({ launchOptions: { args: [`--force-device-scale-factor=${SCALE}`, "--force-color-profile=srgb", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] } });
}

/** The video stack's own database; never Supabase, never the development database. */
function videoDatabaseUrl() {
  const name = process.env.E2E_DATABASE ?? "pmis_videos_e2e";
  if (!name.endsWith("_e2e")) throw new Error(`The 3D start state is made only on an end-to-end database (*_e2e), not ${name}`);
  return `postgres://pmis:pmis@localhost:5440/${name}`;
}

/**
 * Start state T0: takes the 3D shapes off one project of the sample company, so its 3D view starts with the setup
 * card. The towers, floors, BOQ, schedule and progress stay; shapes only place the floors.
 */
export async function withoutShapes(projectCode: string) {
  const db = new Client({ connectionString: videoDatabaseUrl() });
  await db.connect();
  try {
    const res = await db.query(
      `delete from node_shapes s using projects p, tenants t
        where s.project_id = p.id and s.tenant_id = p.tenant_id and p.tenant_id = t.id and t.code = $1 and p.code = $2`,
      [COMPANY.code, projectCode],
    );
    if (!res.rowCount) throw new Error(`${projectCode} of ${COMPANY.name} had no 3D shapes to take off`);
  } finally {
    await db.end();
  }
}

export const sceneCanvas = (page: Page) => page.getByTestId("space-canvas");

/** Waits for the scene's first frame with geometry, and a road's terrain. */
export async function waitForScene(page: Page, opts: { terrain?: boolean } = {}) {
  await expect(sceneCanvas(page)).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
  if (opts.terrain) await expect(sceneCanvas(page)).toHaveAttribute("data-terrain", "ready", { timeout: 60_000 });
}

/**
 * Waits until the scene's labels stand still a little while: they follow the floors on screen, so the camera and the
 * explode have settled. Never by screenshots of the canvas, which would put frames of the canvas's size into the
 * recording's screencast.
 */
export async function sceneAtRest(page: Page) {
  const where = () =>
    sceneCanvas(page).evaluate((canvas) =>
      [...canvas.querySelectorAll("[data-node-id]")]
        .map((l) => {
          const r = l.getBoundingClientRect();
          return `${Math.round(r.x)},${Math.round(r.y)},${(l as HTMLElement).dataset.shown ?? ""}`;
        })
        .join(";"),
    );
  let last = await where();
  let still = 0;
  await expect
    .poll(
      async () => {
        const now = await where();
        still = now === last ? still + 1 : 0;
        last = now;
        return still;
      },
      { message: "the camera comes to rest", intervals: [150], timeout: 30_000 },
    )
    .toBeGreaterThanOrEqual(3);
}

/**
 * The label of a tower or floor in the scene, by its name ("Tower 2"). Labels are drawn over the canvas
 * and hidden from assistive technology (the table carries the same figures), so they are found by their text.
 */
export const sceneLabel = (page: Page, name: string) =>
  sceneCanvas(page)
    .locator('[data-shown="1"] button')
    .filter({ has: page.getByText(name, { exact: true }) })
    .first();

/**
 * Rests the pointer in the empty top-right corner of a figure tile of the node panel, so the viewer's eye goes to the
 * tile while its label, value and amounts stay uncovered. `term` is the tile's label (a `dt`).
 */
export async function restOnTile(page: Page, term: Locator) {
  const tile = term.locator("xpath=..");
  const box = (await tile.boundingBox())!;
  await page.mouse.move(box.x + box.width - 22, box.y + 18, { steps: 12 });
}
