# ADR 0038 - One drawing renderer in react-three-fiber

Date: 2026-12-18.
Status: accepted.
Supersedes ADR 0036.
Plan: `docs/plans/unified-cad-viewer.md`, slice 3.

## Context

ADR 0036 drew DXF with `dxf-viewer`, which brings its own copy of `three`, parses DXF in the browser and cannot show DWG.
The 3D space already uses `three` and react-three-fiber.
Drawings and the 3D space are meant to become one system (plans on levels, regions mapped to nodes).

## Decision

- **`apps/web/src/features/cad`** draws the drawing document (ADR 0037) with react-three-fiber and `three` 0.187, the same copy as the 3D space.
  The design pages and the space import from it, never the other way round.
- **A worker builds the arrays.** `cad.worker.ts` fetches and inflates (`DecompressionStream`) the document, then builds one line batch and one fill batch (ear clipping with `earcut`) per layer, with colours per vertex, as typed arrays handed over without copying.
  Switching a layer is one `visible` flag.
- **Colours for white:** white becomes near black and light colours are darkened (`palette.ts`).
- **Text** is troika (through drei `Text`) with Roboto, only for texts big enough to read on screen and inside the view, at most 350, chosen again when the view stops moving.
- **View:** orthographic camera, `MapControls` without rotation, zoom to the cursor, a "Fit" that uses `robustExtents` (so strays do not make a dot) and an "Areas" list for sheets with several plans.
  Frames are drawn on demand.
- **Picking** is by a grid index over plan regions then an exact test (`RegionIndex`), not by raycasting lines.
  Not used by a screen yet (slice 6).
- **`WebGLGate`** (`components/webgl`) shows a fallback when the browser cannot make a WebGL 2 context: the drawing viewer shows the server's thumbnail and the download; the 3D space says so and its table still works.
  `?nowebgl` forces it in tests.
- **One `three` copy** in the build: `vite.config.ts` puts `three`, react-three-fiber, drei and troika in one `three-vendor` chunk shared by the space and the drawing viewer.
  The worker bundle has no `three` and no `zod` (types only from `@pmis/shared`).

## Rejected

`dxf-viewer` (own `three`, browser parsing, no DWG), `@mlightcad/three-renderer` (ties rendering to its own data model, asks `three` ^0.186), `three-dxf` (unmaintained), the APS viewer (its own `three` fork), xeokit (AGPL).

## Consequences

- Hatch patterns show their boundary, linetypes are solid, drawing fonts are Roboto (shortcut 156); no measuring or markup (shortcut 160).
- Lines are 1 px GL lines.
- Performance on the largest sample (a 20 MB drawing document, 170 000 paths) was not measured with the numbers the plan asks for; do it before slice 4 (docs/plans/unified-cad-viewer.md).
