# Unified CAD viewer and import: build plan

Date: 2026-12-17. Status: proposed, for the product owner's review.
Slice 0 done on `daily-report` (2026-12-18): freeze locks, storage deletes after commit, daily sweep, labels, DWG removed from the browser, e2e moved to `e2e/design-viewer.spec.ts`. Shortcut numbers in this plan run one lower than `docs/shortcuts.md`, where the daily report took 145 (design is 146 to 152 there, and the interim rows are 153 and 154).
Written against `origin/main` at 56d3ce2 (the local `main` checkout was behind it) and `origin/feature/design-module` at 12878f8 (PR #13).
Serves two screens with one capability: the 3D space (ADR 0027, `docs/plans/3d-project-space.md`, `docs/plans/3d-space-phase-a*.md`) and the design module (PR #13: ADR 0043 and 0036, `docs/plans/design-module.md`).
Un-pauses backlog H1 (2D CAD plans, DWG and DXF) and covers H2 (IFC, optional), with H5 (documents in the node panel) along the way.

## 0. Fixed decisions (product owner, 2026-12-17)

1. DWG becomes DXF on the server: LibreDWG `dwg2dxf` runs as a separate process, called from a pg-boss job (ADR 0020) behind a port and adapter.
   No GPL code reaches a browser; ADR 0036's in-browser `@mlightcad/libredwg-web` is removed and superseded.
   ODA (Sustaining, about $7.5k then $4.5k a year) is only the fallback if LibreDWG fails on real files.
2. The design module (`design_files`, `design_versions`) is the documents store H1 needs; there is no second drawings table.
   Design files get links to location nodes, the 3D node panel gets a Drawings tab, and the design file page gets "Open in 3D".
3. One `three` (0.187, main's version) and one react-three-fiber pipeline draw DXF in both the design viewer (2D, orthographic) and the 3D space (plan lines on slabs, regions).
   `dxf-viewer` (own renderer, pins three 0.186, ships three twice, about 630 KB gzip extra) is replaced.

## 1. Inventory

### 1.1 Main's 3D space: reuse as is

| What | Where | Use in the unified viewer |
|---|---|---|
| `three` 0.187, `@react-three/fiber` 9, `@react-three/drei` 10, `three-mesh-bvh` 0.10, `@react-three/postprocessing` | `apps/web/package.json` | The only 3D stack. drei already pulls `troika-three-text` 0.52 (SDF text with `BatchedText`), used for drawing text. |
| Canvas with `frameloop="demand"`, `dpr={[1, 2]}`, `<Bvh firstHitOnly>` picking | `apps/web/src/features/space/Scene.tsx` | Same settings for the 2D viewer canvas; region meshes picked through the same Bvh. |
| Local east-north-up frame in metres around the project origin | `apps/web/src/features/space/geometry/frame.ts` | Target space of plan placement; moves to `packages/shared` so the API can turn placed regions into WGS84 footprints. |
| `node_shapes` with `source in (generated, dxf, ifc)`, one row per node, and the regeneration guard that never touches `dxf`/`ifc` rows (409 on a column whose own shape is imported) | `apps/api/src/db/schema.ts`, `apps/api/src/space/model.service.ts`, `packages/shared/src/space.ts` | Regions and IFC spaces write here; the guard already exists. |
| Extruded level prisms with drei `Edges`, explode, isolate, outline | `apps/web/src/features/space/Building.tsx`, `geometry/massing.ts` | Extended to draw region shapes under an isolated level, and rings with holes. |
| URL state with `node`, `mode`, `at`, `view` | `apps/web/src/features/space/view-model/url-state.ts` | "Open in 3D" deep links with `node` and a new `plan` param. |
| Node panel with tabs (progress, BOQ, schedule, Photon, tasks) | `apps/web/src/features/space/ui/NodePanel.tsx` | Gains a Drawings tab (pays shortcut 106). |
| Light `OpenIn3dLink` that keeps three out of other bundles | `apps/web/src/features/space/ui/OpenIn3dLink.tsx` | Used on the design file page, with search params. |
| HTML pill labels with overlap layout | `apps/web/src/features/space/Labels.tsx`, `labels/layout.ts` | Region names in 3D (not drawing text). |
| Pack `space` config (`stack`: column and level node types; `corridor`) | `packages/shared/src/verticals.ts` | Placement offered only for `stack` packs; the node types that take regions come from the pack. |
| Playwright projects `space-desktop` and `space-tablet` with SwiftShader and screenshot tolerances | `playwright.config.ts` | Widened to the CAD specs. |
| Table view of every node beside the scene | `apps/web/src/features/space/ui/SpaceTable.tsx` | Regions appear there as ordinary nodes; colour is never the only signal. |

### 1.2 PR #13: reuse

| What | Where on the branch | Use |
|---|---|---|
| Folders, files, versions V1..Vn, five statuses, events, freezes, maker-checker, managed review and rework tasks | `apps/api/src/design/design.service.ts`, `apps/api/drizzle/0005_design.sql`, `packages/shared/src/design.ts` | The documents store for H1 and H2, unchanged in shape. |
| Upload in two steps (signed PUT, then `complete` checks the stored size), extension allowlist, inline only for PDF and images | same | DWG, DXF and IFC uploads go the same way; `complete` queues the derive job. |
| Storage prefix per version `{tenantId}/{projectId}/design/{versionId}/` | `apps/api/src/storage/keys.ts` | Derived files live under `derived/` in it, so deleting a version removes them. |
| File page with version switcher, decision buttons, history, comments on `design_file` | `apps/web/src/features/design/DesignFilePage.tsx` | Hosts the new viewer, "Open in 3D", node links, "Place on levels". |
| Viewer UX: fit, layers list with switches, notices for unsupported entities, a failed state without WebGL, a fresh viewer per version (`key`) | `apps/web/src/features/design/DxfViewerPane.tsx` | Parity checklist for the new renderer. |
| Roboto (Apache 2.0) served from `apps/web/public/fonts` | branch | Font for drawing text in troika. |
| Seed with a real small DXF (`staircase-detail.dxf`), design e2e flows | `apps/api/src/db/seed/design.ts`, `e2e/design.spec.ts` | Kept; the DXF one moves into the WebGL Playwright projects. |

### 1.3 Missing for one unified viewer

- Server conversion (DWG to DXF) and a server normaliser (DXF to our own drawing document), with status, retries and limits.
- Derived files per version (converted DXF, drawing document, thumbnail, later IFC fragments) and a status the UI can follow.
- One R3F drawing renderer used by both screens, with a WebGL fallback both screens share (the 3D space has none today).
- Node links on design files, the Drawings tab, "Open in 3D" to a node or a placed plan.
- Plan placement on levels with reference points, typical plans over a range of levels, clipping one plan out of a multi-plan sheet.
- Region extraction (closed outlines and hatches, named from text), model mapping to nodes, `node_shapes` with source `dxf` and provenance.
- Rings with holes in footprints (shortcut 110), region shapes drawn under a level (shortcut 107).
- PDF pages and pins (shortcuts 147, 150), thumbnails (150), a sweep job for unfinished uploads (151).
- IFC models (H2) as an option.

### 1.4 Remove

| What | Why |
|---|---|
| `@mlightcad/libredwg-web`, `apps/web/src/features/design/dwg-to-dxf.ts`, the `libredwgWasm()` plugin in `apps/web/vite.config.ts` | GPL in browsers (decision 1); the WASM is also emitted twice (plugin plus Vite's own asset). |
| `dxf-viewer`, `DxfViewerPane.tsx`, `dxf-worker.ts` | Second three copy in two chunks (decision 3); replaced in slice 3. |
| The sidebar spacing change in `apps/web/src/components/AppShell.tsx` (`space-y-px`, `py-[0.125rem]`) | Global change unrelated to the design module. Later: the Design and Daily report entries made the navigation too tall for a laptop screen, so it is tighter on screens up to 1000px high only. |
| `chokidar` in `apps/api/package.json` devDependencies | Nothing in the branch imports it. |
| Literal "Client rejected", "Design", "Design frozen", "Rejected by the customer" in UI code | Must resolve through labels (`customer`, `design`). |

## 2. Target architecture

### 2.1 Pipeline at a glance

```
upload (signed PUT) -> complete -> job design.derive (pg-boss, in the same transaction)
  -> API job downloads the version bytes from storage
  -> cad-converter service (private network):
       DWG: dwg2dxf child process (LibreDWG, sandboxed)  -> converted.dxf
       DXF: normaliser (TypeScript) -> CadDrawing v1 (validated by the shared zod schema)
            region extraction, robust extents, summary, thumbnail.png
  -> API validates the CadDrawing, writes derived files under {version prefix}/derived/, marks the derivation ready
browser: worker fetches drawing.v1.json.gz -> typed arrays per layer -> R3F <CadDrawing> in 2D viewer or on a 3D slab
```

The browser never parses DXF or DWG.
It reads only our own versioned document, like the schedule import reads only `ScheduleDocument` (ADR 0025).

### 2.2 Drawing document (`CadDrawing` v1)

Defined once in `packages/shared/src/cad-drawing.ts` (types and zod schema, `version: 1`), shared by the converter, the API and the web worker.

- `source`: format (`dxf` or `dwg`), DWG version code (for example `AC1032`), file name, converter name and version.
- `units`: `$INSUNITS` as found and `metresPerUnit` (null when unitless; the user confirms it at placement).
- `offset`: the drawing coordinate subtracted from every point, so values stay small for float32 on the GPU (drawings in state-plane or site coordinates of six or seven digits otherwise jitter).
- `extents` and `robustExtents` (trimmed of far-away stray entities, the usual cause of a "fit" that shows a dot).
- `layers`: name, colour as RGB, on, frozen, linetype name, entity count.
- `blocks`: definitions with their own primitives; `inserts` reference them with position, scale, rotation and array counts.
  Dimension entities point at their anonymous `*D` blocks, so dimensions arrive as ordinary block geometry.
- Primitives in model space, grouped by layer: polylines (with bulges), lines, arcs, circles, ellipses, splines (fitted to polylines by the normaliser), solid fills and hatch rings (pattern hatches keep their boundary only in v1).
- `texts`: plain string (MTEXT codes stripped), position, height, rotation, alignment, layer; block attributes (`ATTRIB`) included, since room names often live there.
- `regions`: candidate outlines (section 2.6) with a stable key, rings with holes, area, source (`polyline`, `hatch`, `circle`), layer and label.
- `layouts`: paper space names and viewport count, summary only in v1.
- `warnings` and `stats` (entity counts by type, unsupported entity types, unresolved xrefs).

Stored as `drawing.v1.json.gz`; the worker inflates it with the native `DecompressionStream`.
A binary encoding can come later behind `version: 2` if sizes demand it; the version field is the seam.

Curve tessellation lives in `packages/shared/src/cad/tessellate.ts` and is used by the browser worker, the thumbnail and region extraction, so all three agree.

### 2.3 Web folder layout

A new feature `apps/web/src/features/cad/`, imported by `features/design` and `features/space`, never the other way round.

```
features/cad/
  index.ts                 public surface: CadViewer2D, CadPlanLayer, useCadDrawing, types
  drawing/                 pure TS, unit tested: decode, block expansion, tessellation glue, fills (earcut via three ShapeUtils),
                           layer batching, robust fit, flatbush spatial index for 2D picking
  worker/cad.worker.ts     fetch + inflate + build transferable typed arrays per layer and per colour
  render/                  CadLines.tsx (one LineSegments per layer batch, vertex colours), CadFills.tsx, CadText.tsx
                           (troika BatchedText, culled below about 4 px on screen), CadRegions.tsx (meshes for picking and tint),
                           palette.ts (ACI to RGB, black and white swap for a white background)
  view2d/                  CadViewer2D.tsx (OrthographicCamera, drei MapControls with rotation off, zoom to cursor, fit),
                           LayersPanel.tsx, Toolbar.tsx, CadThumbnailFallback.tsx
  placement/               ReferencePointPicker.tsx, ClipBoxTool.tsx (one plan out of a multi-plan sheet)
  regions/                 RegionMappingTable.tsx, PickInsideTool.tsx (slice 6b)
components/webgl/WebGLGate.tsx  light check (webgl2 context, lost-context handling), fallback slot; used by the space and cad
```

- One three chunk: `apps/web/vite.config.ts` gets a `manualChunks` rule that puts `three`, R3F, drei and troika in one `three-vendor` chunk shared by the space route and the design file viewer.
- On-demand frames: `invalidate()` on camera change, layer toggles and data arrival; nothing animates when idle.
- Picking in 2D: a flatbush index over entity and region bounding boxes in drawing coordinates, then an exact point-to-segment or point-in-ring test in the worker; three-mesh-bvh raycasting is for region meshes in the 3D scene (already wrapped by `<Bvh>`).
  Raycasting thin lines with a BVH is costly and imprecise; a 2D index is the right tool for a flat drawing.
- Text: troika `BatchedText` with Roboto; one batch per layer, hidden with its layer; SHX and TrueType styles in the drawing are ignored in v1 (shortcut).
- Lines are 1 px GL lines; a fat line (`LineSegments2`) only for the hovered or selected region outline.
- The 2D viewer shows the thumbnail PNG and a download button when `WebGLGate` fails; the 3D space shows the table view with a notice (new, slice 3).

### 2.4 Plan on a level in the 3D space

- `CadPlanLayer` takes a drawing, a placement transform and a level elevation, and draws the plan in the scene's frame (local `[x, y]` to scene `[x, h, -y]`, per `frame.ts`), 2 cm above the slab top, with `polygonOffset` on the slab material against z-fighting.
- Plan lines show when a level is isolated, or for every visible level in a "plans" toggle; a whole tower of plans at once is unreadable and costly.
- Regions mapped to nodes are drawn by `Building.tsx` from `node_shapes` like any shape: a translucent prism the level's height, coloured by the node's progress, selectable, with an outline when selected.
  The scene does not need the drawing to show regions; the drawing is only the backdrop.

### 2.5 Placement and reference points

- A placement puts one design file version on one or more levels of one column (one typical plan for levels 1 to 9 is one placement with nine levels).
- Transform: drawing units to metres (`metresPerUnit`, confirmed by the user), then a similarity transform (rotation and translation, scale locked to 1) from two reference point pairs.
  When the two pairs imply a scale more than 0.5% off 1, the screen says the units are probably wrong instead of stretching the plan.
- Reference points are named and belong to the column (for example grid intersections "A1" and "D4"): their local east and north are set once, on the first plan, by clicking the plan point and then the matching footprint corner, or by typing coordinates.
  Every later plan of that column only clicks "A1" and "D4" in its own drawing, so every level lines up on the same origin (backlog H1).
- A clip box (in drawing units) picks one plan out of a sheet that holds several.
- The math lives in `packages/shared/src/cad-placement.ts` with the frame math moved to `packages/shared/src/space-frame.ts`; the API computes footprints, the browser previews with the same code.

### 2.6 Regions and model mapping

- "Region" is the CAD outline that can become a node's shape; the word "zone" is already a building pack node type, so the glossary keeps them apart.
- Extraction (in the converter): closed polylines, circles and hatch boundaries on any layer, snapped with a tolerance from the units, inner rings assigned as holes; a region's label is the text or block attribute whose insertion point lies inside it, preferring the largest text nearest the centroid.
  The region key is a hash of the layer and the ring rounded to the tolerance, so a new version with the same room keeps its mapping.
- Mapping screen: layers get a role (`regions`, `reference`, `hidden`); regions on `regions` layers are matched to the children of each placed level by name (label against node name or code, with a pattern per placement such as "{level}{label}" for typical plans), then confirmed by the user.
  Which node types a region may map to comes from the pack's `space` config (a new `regionTypes` list, for example the building pack's unit and zone types), never from core code.
- Applying a mapping writes `node_shapes` rows with source `dxf`: footprint in WGS84 (from local metres through the shared frame), base elevation and height from the level, and the placement as provenance.
  Unmapped layers and regions stay reference only.
- Where rooms are drawn as loose lines and never closed (slice 1 tells how often), slice 6b adds "pick inside": the worker builds the planar faces of the line network around the clicked point and offers that face as a manual region.

### 2.7 Server side

- **`services/cad-converter/`**, a new npm workspace and container on Node 22 (same base as the app image), stateless HTTP like the schedule converter (ADR 0025):
  - `POST /derive` takes the raw DWG or DXF and returns a zip (fflate) with `drawing.v1.json`, `thumbnail.png` and, for DWG, `converted.dxf`.
  - `GET /health`; 415 for a format outside the allowlist, 422 for an unreadable file, both with a message for people.
  - LibreDWG built from a pinned release in a builder stage (`dwg2dxf` only, copied to the runtime stage), run per request with `spawn` in a fresh directory under `/tmp`, killed after 120 s, under `prlimit` (CPU 120 s, address space 2 GB, file size 512 MB, no core files), at most 2 conversions at a time.
  - Normaliser and region extraction in TypeScript in the same process, with its own timeout and a heap cap (`--max-old-space-size`), so a hostile DXF kills the converter, never the API.
  - Thumbnail: an SVG built from the validated drawing (no text from the file in it), rasterised with `sharp` to a 640 px PNG.
  - Non-root user, no secrets, no database, nothing kept.
  - Licence: LibreDWG is GPL-3.0; it runs as a separate program on our servers and is never distributed, so nothing changes for our code.
    If the product ever ships on-premises, the converter ships with LibreDWG's licence and source offer.
- **API port and adapter** in `apps/api/src/design/cad/`:
  - `cad-converter.port.ts` (`CadConverter.derive(bytes, format): Promise<DerivedBundle>`), `cad-converter.http.ts` (the adapter, at `CAD_CONVERTER_URL`), a fixture adapter for tests.
    An ODA adapter would be a second implementation of the same port.
  - `design-derive.job.ts`: queue `design.derive`, sent with `inTransaction(tx)` from `completeVersion`; downloads the bytes, calls the port, validates the drawing with the shared zod schema, uploads the derived files, marks the derivation `ready` in one transaction that also checks the version still exists (else deletes the derived prefix after commit).
  - Retries on the default policy for converter down, 5xx and timeouts; 415, 422 and a schema failure fail at once with the message kept for the UI.
  - A "Try again" action for a failed derivation (`design` create), and `npm run design:rederive -w @pmis/api -- --converter-below <version>` for a converter upgrade.
- **Limits**: upload cap stays 100 MB (design files); the converter refuses input over 100 MB and output over 512 MB of DXF or 64 MB of drawing JSON, which the API checks again.
- **Storage keys** (in `apps/api/src/storage/keys.ts`): `{tenantId}/{projectId}/design/{versionId}/derived/converted.dxf`, `.../derived/drawing.v1.json.gz`, `.../derived/thumbnail.png`, later `.../derived/model.frag`.
  Served through `GET /projects/:projectId/design/files/:id/versions/:versionId/derived/:kind`, a redirect to a short signed link, so the bucket CORS rule for GET from the web origin (already needed by PR #13) stays the only storage change.
- **Docker and Railway** (ADR 0030, `docs/plans/docker-deployment.md` sections 5, 7, 8 and 13):
  - `docker-compose.yml` gains `cad-converter` on port 9096 with the same hardening as the schedule converter (`read_only`, `tmpfs /tmp` capped, `cap_drop: ALL`, `no-new-privileges`, `pids_limit`, `mem_limit: 2g`, no DNS).
  - `.railway/railway.ts` gains a third service `cad-converter`, private network only, watch patterns `services/cad-converter/**` and `packages/shared/**`, restart `ON_FAILURE`; `CAD_CONVERTER_URL` on `app` as a reference to its private domain.
    The Railway hardening gap is the same as the schedule converter's; shortcut 113 is widened to name both converters rather than adding a new row.
  - The e2e stack (`npm run e2e`) and the help video workflow already need only `docker compose up -d`; the converter comes up with it.
  - Without `CAD_CONVERTER_URL`, uploads still work, the version shows "Drawing preview unavailable", and DWG and DXF download as files.

## 3. Data model

Glossary terms go into `docs/domain-model.md` section 3 before code (each slice adds its own):

| Term | Meaning |
|---|---|
| Drawing document | Our own versioned form of a CAD drawing (`CadDrawing`), made on the server from a DWG or DXF; every screen reads it, never the original file. |
| Derived file | A file the server makes from a design file version (converted DXF, drawing document, thumbnail, model fragments), kept beside the version and removed with it. |
| Derivation | The server's processing of one version, with a status: queued, running, ready, failed, unsupported. |
| Node link | A link from a design file to a location node; a file can link to many nodes, and a node shows the files linked to it and to its subtree. |
| Plan placement | A design file version placed on one or more levels of a column, with units, a clip box and two reference points. |
| Reference point | A named point of a column (for example a grid intersection) with its local east and north, so every placed plan lines up on the same origin. |
| Plan region | A closed outline in a drawing (polyline, circle or hatch, or picked inside by hand) that can become a node's shape; not the same as the zone node type. |
| Model mapping | The link from a CAD layer, plan region or IFC element to a location node, per placement. |
| Pin | A comment on a point of one version: a page and a point in PDF units, or a point in drawing units. |

Tables (every one with `tenant_id`, and `project_id` where it is project data; every query filters by them):

| Table | Columns that matter | Slice |
|---|---|---|
| `design_derivations` | `version_id` (unique, fk cascade), `status` (check), `error`, `converter` (name and version), `summary jsonb` (units, extents, layer list, DWG version, warnings, stats), `started_at`, `finished_at` | 2 |
| `design_artifacts` | `version_id` (fk cascade), `kind` (`converted_dxf`, `drawing`, `thumbnail`, `model_fragments`), `storage_key`, `size_bytes`, `sha256`; unique (`version_id`, `kind`) | 2 |
| `design_file_nodes` | `file_id` (fk cascade), `node_id` (fk cascade), `created_by`, `created_at`; primary key (`file_id`, `node_id`) | 4 |
| `reference_points` | `column_node_id`, `name`, `east_m`, `north_m` (numeric); unique (`column_node_id`, `name`) | 5 |
| `model_placements` | `kind` (`plan`, `ifc`), `file_id`, `version_id` (the version placed), `column_node_id`, `metres_per_unit` (numeric), `clip jsonb`, reference point names and their drawing coordinates, computed `transform jsonb`, `created_by`, `updated_at` | 5 |
| `model_placement_levels` | `placement_id` (fk cascade), `level_node_id`, `provides_regions` (bool); partial unique index on `level_node_id` where `provides_regions` | 5 |
| `model_mappings` | `placement_id` (fk cascade), `kind` (`layer`, `region`, `ifc_storey`, `ifc_space`), `source_key`, `level_node_id` (null for layer roles and storeys), `node_id` (null for reference), `role`; unique (`placement_id`, `kind`, `source_key`, `level_node_id`) | 6 |
| `plan_regions` | manual regions only (slice 6b): `placement_id`, `key`, `rings jsonb` in drawing units, `label` | 6 |
| `design_pins` | `file_id`, `version_id`, `comment_id` (unique), `page` (null for drawings), `x`, `y` (numeric, PDF units or drawing units) | 7 |
| `node_shapes` (changed) | new `placement_id` (fk to `model_placements`, cascade), check: `source = 'generated'` or `placement_id is not null`; footprint keeps `geometry(Polygon, 4326)` and its holes are now drawn | 6 |

- Placements and mappings are space data, guarded by `locations` edit plus `design` view; they are allowed while the design is frozen, since they change no design file.
- Node links need `design` edit, and are allowed while frozen (a link is not an upload, decision, move or delete); every link and unlink is a `design_events` row.
- Deleting a design file cascades to its placements, so its `dxf` shapes go with it, and the 3D space falls back to the generated shapes.
- When a newer version of a placed file is approved, the placement shows "V3 approved, placed from V2" with an "Update" action that re-applies the mapping by region key and lists regions that disappeared.

## 4. ADRs and shortcuts

ADRs:

- **ADR 0036** (on the branch): before PR #13 merges, rewritten to DXF only as an interim (no DWG in the browser), status "accepted, to be superseded by ADR 0037"; marked superseded when slice 3 lands.
- **ADR 0037 - CAD conversion and the drawing document** (slice 2): LibreDWG in `cad-converter` behind a port, derived files per version, `CadDrawing` as the contract, limits, sandboxing, failure modes table in the style of ADR 0025, ODA as the named fallback with its trigger (section 8).
- **ADR 0038 - One drawing renderer in react-three-fiber** (slice 3): three 0.187 only, worker decoding, 2D picking by spatial index, troika text, shared WebGL fallback; rejected alternatives: `dxf-viewer`, `@mlightcad/three-renderer` (ties rendering to its own data model in the browser and asks three ^0.186), three-dxf (unmaintained), the APS viewer (own three fork), xeokit (AGPL).
- **ADR 0039 - Plans on levels: placement, reference points, regions and model mapping** (slice 5, completed in 6): amends ADR 0027 (provenance on `node_shapes`, holes, regions under a level, Drawings tab) and ADR 0035 (node links, derived files).
- **ADR 0040 - IFC models** (slice 8, only if taken up): web-ifc (MPL-2.0) and `@thatopen/fragments` (MIT) in the converter and the browser, storeys and spaces mapped by GUID.

Shortcuts (numbers after PR #13's 147 to 151):

| No. | Shortcut | Paid back |
|---|---|---|
| 152 | DXF is drawn by `dxf-viewer` with its own three copy until the shared renderer lands. | Slice 3 |
| 153 | DWG files only download until server conversion lands. | Slice 2 |
| 154 | Pattern hatches show their boundary only; linetypes are drawn solid; SHX and drawing fonts are replaced by Roboto. | When a customer asks |
| 155 | Paper space layouts and viewports are listed, not drawn; only model space is drawn. | After slice 1 if samples need it |
| 156 | External references (xrefs) are reported, not loaded. | After slice 1 if samples need it |
| 157 | No measuring or markup in the 2D viewer. | Later |
| 158 | A converter upgrade re-derives old versions only through a script. | Later, as a job |

Existing shortcuts paid: 106 (slice 4), 107 and 108's DWG and DXF part (slice 6), 110 (slices 5 and 6), 147 (slice 7), 150 (slices 2, 3 and 8), 151's sweep half (slice 0); 113 widened to name the CAD converter.
`docs/backlog-shortcuts.md`: H1 and H5 point to this plan and close with slice 6, H2 with slice 8; the H1 converter decision row is answered (LibreDWG, ODA fallback).

## 5. Ordered slices

Each slice ends with `npm run check` passing and its docs (glossary first, ADR, shortcuts, demo script) updated in the same branch.
Screenshot tests run in the SwiftShader projects: `playwright.config.ts` widens `SPACE_SPECS` to `/(space|cad|design-viewer)\.spec\.ts$/`.

### Slice 0 - Fix PR #13's review items, then merge

Scope (on `feature/design-module`, retargeted to `main` since its base `order-and-client-billing` is merged):
- Freeze race: `freeze()` reads files through `tx` (`fileRows` takes a `db | tx`), and every writer (`startFile`, `startVersion`, `completeVersion`, `decide`, `update`, `remove`, folder changes) takes `pg_advisory_xact_lock_shared(hashtext('design:' || projectId))` while `freeze` and `reopen` take the exclusive lock; transaction-level advisory locks are safe on the transaction pooler (ADR 0024).
- Storage after commit: `remove()`, `sweep()` and `discard()` collect prefixes and delete them after the transaction commits; a failed delete is logged and left for the sweep.
- A daily pg-boss sweep job for unfinished uploads older than a day and orphan prefixes (pays the second half of 151).
- Labels: "Client rejected", "Rejected by the customer", "Design", "Design frozen", "Design review", "Design pending" through `L("customer")` and `L("design")` in `packages/shared/src/design.ts` and the design pages.
- Remove `@mlightcad/libredwg-web`, `dwg-to-dxf.ts` and the vite plugin; DWG downloads (shortcut 153); rewrite ADR 0036 as DXF-only interim; keep `dxf-viewer` (shortcut 152).
- Revert the AppShell spacing change (replaced by a tighter spacing on short screens only, needed by the longer navigation); drop `chokidar`.
- Move the DXF e2e into `e2e/design-viewer.spec.ts` under the SwiftShader projects with a screenshot.
Acceptance:
- API test: a freeze racing a decision and an upload completion (two connections, deliberate interleaving) never leaves a frozen design with an unapproved latest version.
- API test: a forced rollback in `remove()` leaves the stored bytes in place.
- `vite build` output contains no `libredwg` file; `grep -ri "client rejected" apps/web/src` finds nothing.
- `e2e/design-viewer.spec.ts` screenshot of the seeded staircase DXF passes in `space-desktop`.
Risk: low.

### Slice 1 - Profile the client samples (and choose the DXF parser)

Runs when the owner places the files in `docs/samples/cad/` (gitignored by `docs/samples/*`, never committed).
No samples are in the repo today (checked 2026-12-17), so nothing has been profiled yet.

Scope:
- `services/cad-converter/Dockerfile` builder stage with LibreDWG pinned, usable on its own as `docker compose run cad-converter profile /samples`.
- `services/cad-converter/src/profile.ts`: for every file, writes `out/cad-profile/<file>.json` and one `out/cad-profile/report.md` (gitignored `out/`).
- Measures: DWG version codes and conversion success and time; file sizes; units (`$INSUNITS`, unitless share, extents that betray millimetres); model space against paper space use, layouts and viewports; plans per sheet (clusters of geometry); xrefs (count, resolved or not); blocks (count, nesting, inserts); layer names and naming scheme (AIA, ISO 13567, ad hoc); share of room-like outlines that are closed polylines or hatches against loose lines; where room names live (TEXT, MTEXT, block attributes) and the share of regions that get a label; text fonts (SHX, TrueType, scripts other than Latin); entity types we would not draw.
- Parser bake-off on the same files: `@mlightcad/data-model` (MIT, active, hatches and blocks) against `dxf-parser` (MIT, stale, no hatch boundaries), both in Node, scored on entity coverage, speed and memory.
- Fidelity check: each converted DWG drawn by our normaliser into a PNG and compared by eye with a PDF of the same sheet from the client.
How results change the plan:

| Finding | Change |
|---|---|
| More than 10% of DWGs fail or draw wrongly in LibreDWG | Build the ODA adapter behind the same port (ADR 0037 names this trigger); budget the licence. |
| Rooms mostly loose lines, under about half closed | Slice 6b (pick inside) moves before automatic mapping. |
| Most sheets hold several plans | The clip box becomes a required step in slice 5. |
| Room names mostly in block attributes or missing | Label extraction weights attributes; matching leans on order and position. |
| Plans mostly in paper space or xrefs common | Pay shortcut 155 or 156 inside slice 3. |
| Files over 100 MB | Raise the upload and converter caps with measured memory. |
| Unitless drawings common | The placement screen guesses from extents and asks; no silent default. |

Acceptance: `report.md` exists for every sample with every measure above, and this plan is revised with the findings before slice 3 starts.

#### Findings (22 December 2026)

Profiled after slices 2 and 3 were built, with `node services/cad-converter/profile.mjs <folder>` through the running converter.
The reports name the client's files, so they stay in the gitignored `out/cad-profile/`.
Five sheets, each as DWG and as the DXF made from it.

| Sheet | DWG release | DWG MB | Convert, s | Drawing MB (gzip) | Paths | Regions | Regions with a label |
|---|---|---|---|---|---|---|---|
| Basement | AC1015 | 1.2 | 2.8 | 4.7 (0.9) | 10,189 | 4,423 | 1% |
| Ground floor | AC1018 | 2.1 | 3.3 | 10.9 (2.8) | 50,145 | 6,614 | 3% |
| First floor | AC1018 | 1.7 | 3.1 | 8.4 (2.3) | 46,455 | 5,118 | 4% |
| Typical floor | AC1018 | 5.0 | 7.6 | 19.9 (4.8) | 170,142 | 7,403 | 3% |
| Terrace | AC1018 | 0.7 | 2.1 | 0.9 (0.2) | 7,056 | 942 | 23% |

- Every DWG converts in LibreDWG, so the ODA trigger is not met.
  The DXF files were refused at first because they start with a comment; that is fixed.
- Only the terrace sheet says its unit (millimetres), so the placement screen must keep asking.
- No paper space layouts and no xrefs.
- Most sheets hold several groups of geometry (1 to 12), so the clip box stays.
- Layer names are ad hoc (`WALL`, `DOOR`, `TEXT-1`), following neither AIA nor ISO 13567.
- Room names are in TEXT and MTEXT, with no block attributes.
- Closed outlines carry labels in 1 to 23% of cases, so picking inside and names from the drawing matter more than closed polylines.
- REGION entities (up to 570 a sheet) are not drawn (shortcut 157).

Not done: the parser bake-off (the converter's own parser was built in slice 2) and the comparison with the client's PDFs (no PDFs were provided).
Risk: low to do, high in what it may reveal.

### Slice 2 - Server conversion and derived files

Scope: `services/cad-converter/` (server, normaliser chosen in slice 1, region extraction v1, thumbnail), `packages/shared/src/cad-drawing.ts`, `packages/shared/src/cad/tessellate.ts`, `apps/api/src/design/cad/*`, `design_derivations` and `design_artifacts` (migration `0009_design_derivations.sql`), storage keys, derived route, `env.ts` (`CAD_CONVERTER_URL`), `docker-compose.yml`, `.railway/railway.ts`, `docs/plans/docker-deployment.md` sections 5, 7, 8 and 13, ADR 0037.
The design file page shows the derivation status ("Preparing the drawing", failed with the reason and "Try again"), and the list shows thumbnails.
DWG then opens in the interim viewer through `converted.dxf` (shortcut 153 paid).
Acceptance:
- Converter tests (`npm test -w @pmis/cad-converter`): synthetic DXF fixtures round-trip into `CadDrawing` matching committed golden files; truncated, garbage and oversize files answer 422 or 413; a DXF that loops forever is killed at the timeout; the DWG fixture converts.
- API tests with a fixture adapter (no converter needed for `npm test`): upload and complete queue one job; a ready derivation has its three files under the version prefix; 422 fails without retry, 503 retries; deleting the version removes the derived prefix; tenant isolation on the derived route.
- One integration test against the real converter when `CAD_CONVERTER_URL` answers.
- Playwright: upload a DWG fixture, see "Preparing the drawing", then the drawing.
Risk: medium (LibreDWG build, Railway memory).

> **Slices 2 and 3 done (2026-12-18).** Built as written, with these differences: the drawing document has no `blocks` or `inserts` (the converter expands them) and gains `areas`; DWG is read by LibreDWG as WebAssembly in a worker thread, not `dwg2dxf` under `prlimit` (ADR 0037); the migration is `0010_design_derivations.sql`; existing versions are queued at API start; the 3D space shows a notice without WebGL and keeps its table; picking (`RegionIndex`) is built and tested but no screen uses it yet. Not done: the list thumbnails, the speed measurements of the acceptance list (the viewer's were taken on 2026-12-24, recorded in ADR 0038), a DWG fixture committed for tests (client files stay out of the repo; the real-DWG test runs where `docs/samples/cad` exists). Plan shortcut numbers 152 to 158 are 153 to 160 in `docs/shortcuts.md`; 153 and 154 are paid.

### Slice 3 - Shared R3F renderer replacing `dxf-viewer`

Scope: `apps/web/src/features/cad/**`, `apps/web/src/components/webgl/WebGLGate.tsx`, `apps/web/vite.config.ts` (`manualChunks`), `DesignFilePage.tsx` uses `CadViewer2D`; the 3D space wraps its canvas in `WebGLGate`; remove `dxf-viewer`, `DxfViewerPane.tsx`, `dxf-worker.ts`; ADR 0038; ADR 0036 superseded.
Parity with the interim viewer: pan, zoom to cursor, fit, layer switches, hatches and solids, dimensions, text, notices for what is not drawn, a fresh view per version.
Acceptance:
- Unit tests for decode, block expansion, robust fit and picking in `features/cad/drawing`.
- `e2e/design-viewer.spec.ts` screenshots of the seeded DXF and a DWG fixture at fit and at a fixed zoom; a layer switched off disappears from the screenshot.
- With WebGL disabled (`--disable-webgl` project or a stubbed context), the design viewer shows the thumbnail and the 3D space shows its table with a notice.
- `vite build`: one `three` copy in the output (checked by a small script over the Rollup stats), no `dxf-viewer` module; the design viewer's extra gzip weight over the space chunk is reported in the pull request.
- The largest sample opens in under 3 s after the derivation is ready and pans smoothly on the development laptop (measured and recorded in ADR 0038).
Risk: medium (text quality and performance on big sheets).

> **Slice 4 done (2026-12-18).** Migration `0011_design_file_nodes.sql`; the files of a location come from `GET .../design/files?node=` (the location and everything below it through `ltree`); the panel counts them from that list rather than from the node summary (shortcut 161, which replaces 106); the link picker is on the file page (`Link` / `Change links`). Tested in `apps/api/test/design-nodes.test.ts` and in `e2e/design-viewer.spec.ts`.

### Slice 4 - Node links, Drawings tab, Open in 3D

Scope: `design_file_nodes` (migration), routes `PUT /projects/:projectId/design/files/:id/nodes` and `GET /projects/:projectId/design/files?node=:nodeId` (node and subtree via `ltree`), link picker on the design file page, Drawings tab in `NodePanel.tsx` (thumbnail, name, latest status, link to the file), drawing count in the node summary, `OpenIn3dLink` taking `search` (`node`, later `plan`), label `drawing`.
Acceptance:
- API test: a file linked to a level shows for that level and for its column, not for a sibling level; tenant isolation; links need `design` edit; a link while frozen is accepted and recorded as an event.
- Playwright (`space.spec.ts`): select a level, open Drawings, follow the file; from the file page "Open in 3D" selects the linked node.
- The tab is hidden for a role without `design` view.
Pays back 106 (H5).
Risk: low.

> **Slice 5 done in part (2026-12-18).** Done: migration `0012_model_placements.sql`, `space-frame.ts` and `cad-placement.ts` in shared, `GET/PUT/DELETE /projects/:id/space/plans`, the placement card and modal on the file page, `CadPlanLayer`, the Plans toggle and the `plans` URL param, ADR 0039, tests (math, API, e2e screenshot). Not done: holes in footprints in `massing.ts` (shortcut 110 stays), a seeded typical plan for the plan's screenshot (the e2e places the seeded staircase drawing instead), the unit-test of the frame round trip in shared (it stays in the web tests through the re-export). Shortcuts 162 and 163 are new.

### Slice 5 - Plan on a level, with reference points

Scope: `reference_points`, `model_placements`, `model_placement_levels` (migration), `packages/shared/src/space-frame.ts` (moved from `apps/web/src/features/space/geometry/frame.ts`, which re-exports it), `packages/shared/src/cad-placement.ts`, `apps/api/src/space/plans/` (placement service and controller), `GET /projects/:projectId/space/plans`, "Place on levels" from the design file page (units, clip box, two reference points, level range), `CadPlanLayer` in `Scene.tsx`, a `plan` param in `url-state.ts`, a plans toggle in the space chrome, holes drawn in `massing.ts` (110); ADR 0039.
Acceptance:
- Unit tests: the similarity transform from two pairs, the unit-mismatch warning, frame round trips.
- API test: a placement on levels 1 to 9 lists nine levels; reference points are shared by a second placement on the same column; a placement on a corridor project is refused (pack kind).
- Playwright screenshot: the seeded typical plan on an isolated level lines up with the footprint at the top camera preset.
Risk: medium (the placement screen's usability).

> **Slice 6 done in part (2026-12-18).** Migrations `0013_model_mappings.sql` and `0014_placement_pattern.sql`; shared `cad-regions.ts` (names, pattern, matching); `GET/PUT /space/plans/:id/mapping` and `POST /space/plans/:id/update`; the mapping screen (layer roles, pattern, per level region to node) and "Update to V3" on the placement card; region prisms in `Regions.tsx`. Not done: 6b (`plan_regions` and the pick-inside tool), holes (shortcut 110), the pack-wide check of a typical plan on levels 1 to 9 with a real DWG (the tests use a fixture and the seeded staircase drawing). Shortcuts 107 and 108 are reworded, 164 is new.

### Slice 6 - Regions and model mapping

Scope: `model_mappings`, `node_shapes.placement_id` (migration), the mapping screen (layer roles, region matching with a pattern per placement, confirm), apply writes `dxf` shapes, region prisms under a level in `Building.tsx`, "Update to V3" on a placement; 6b `plan_regions` and the pick-inside tool; pack `space.regionTypes`.
Acceptance (backlog H1):
- A typical floor plan DWG placed on levels 1 to 9 shows its regions on every one of those levels, lined up with the tower footprint.
- A region mapped to a unit node is selectable in 3D and its panel shows that unit's allocations.
- Answering the building questions again leaves `dxf` shapes unchanged (API test).
- Deleting the design file removes its `dxf` shapes, and the level draws its generated shape again.
- A new version with the same rooms keeps every mapping by region key; a removed room is listed, not silently dropped.
- Playwright screenshot of an isolated level coloured by progress per region.
Pays back 107, 108 (DXF and DWG), 110.
Risk: medium to high (real drawings are messy; slice 1 sets the expectation).

> **Slice 6b done (2026-12-18).** Pick-inside (`faces.ts`, `PickInsidePanel.tsx`), `plan_regions` (migration `0015_plan_regions.sql`), `POST/DELETE /space/plans/:id/regions`, the label rule in the converter (version 2). Tested on the real first floor sheet: 30 rooms picked in 8 s, 30 valid shapes written whose areas equal the picked areas; see ADR 0039 for what the layers and openings do to the result. Not done: a flat-level region for repeated room names (shortcut 166) and holes (110).

### Slice 7 - PDF pages and pins

Scope: `react-pdf` (pdfjs-dist, Apache-2.0) in `features/design` for PDFs (page navigation, zoom), worker loaded lazily; `design_pins` (migration); pins on PDFs in PDF units with the page, and on drawings in drawing units through `CadViewer2D`; a comment made from a pin carries the version; thumbnails for PDFs (first page, rendered in the converter with pdfjs).
Acceptance: an API test that a pin needs `design` view and belongs to the file's tenant; Playwright places a pin on page 2 of a PDF and on the DXF, reloads and finds both at the same spot (screenshot).
Pays back 147 and the page navigation part of 150.
Risk: low to medium.

### Slice 8 - IFC models (H2, optional)

Scope: the converter turns IFC into `@thatopen/fragments` (`model.frag`) plus a summary (storeys with elevations, spaces with GUIDs, names and footprints) with web-ifc; the design viewer draws the fragments in the same R3F canvas with a perspective camera; a placement of kind `ifc` maps storeys to levels and spaces to region nodes by name with a confirm step, writing `ifc` shapes; 3DM views through three's `3DMLoader` (rhino3dm, MIT) with no mapping; RVT and SKP stay downloads with a hint to export IFC; ADR 0040.
Acceptance (backlog H2): a sample IFC with 10 storeys maps to 10 level nodes, and the 3D space draws the model's storeys in place of the generated levels; `@thatopen/fragments` runs on three 0.187 with no second three copy (bundle check).
Pays back 108 (IFC) and the model part of 150.
Risk: medium (fragments on three 0.187 untested; IFC files are large).

## 6. Merge recommendation

Reshape PR #13 lightly (slice 0) and merge it before any of the work above; do not merge it as it is, and do not rebuild it.

- The business half (folders, versions, review, freeze, tasks, comments) is sound, tested, and is the documents store this plan builds on; holding it back delays H5 and the demo for nothing.
- As it is, it would put GPL WebAssembly on `main`, and the hosted environment deploys from `main`: serving it to browsers is the distribution decision 1 avoids.
- The review bugs (freeze race, storage deletes inside the transaction) are cheaper to fix while the code is fresh and before real data exists.
- The viewer is isolated in four files, so keeping `dxf-viewer` as an interim (shortcut 152) costs one lazy chunk until slice 3 and keeps DXF viewing for demos.
- First retarget the PR to `main`: its base `order-and-client-billing` is merged, and the remaining diff is the design module only.

## 7. Open questions for the product owner

1. Which client and project drive H1, and what matters first for them: clickable unit regions with progress, or the plan as a backdrop on the slab?
2. May a version that is not approved be placed and write shapes (proposed: yes, with a "not approved" badge), or only approved versions?
3. Can the client provide PDFs of the same sheets (for the fidelity check) and one small drawing we may commit as a test fixture, saved as DWG 2013 and 2018?
4. The LibreDWG failure rate that triggers buying ODA (proposed: more than 10% of the client files fail or draw wrongly).
5. Until slice 3, keep `dxf-viewer` for DXF (proposed), or make DXF download-only like DWG?
6. IFC (slice 8): is there a customer with models, and should elements be drawn or only storeys and spaces?
