# Phase A: 3D project space for buildings and roads

## Context

`docs/plans/3d-project-space.md` records the product discussion: a 3D space per project where users drill into towers, floors and road layers and see progress, BOQ, schedule and observations in place.
Phase A is the first build: shapes come from the location tree plus a few questions (no CAD yet), for both verticals, with a time slider (4D replay) as a must-have for the demo.
The 3D model is a view of the location tree; no business rule moves into it.
The bar is maximum functionality and maximum UX: it must look and feel premium.
CAD import (backlog H1: 2D DWG/DXF first; H2: IFC optional) is a later plan; Phase A stores shapes so H1 and H2 write the same records.

## What exists and is reused

- `location_nodes.geom` (geometry 4326) exists but nothing reads or writes it (`apps/api/src/db/schema.ts:244`).
- Packs: `BUILDING_PACK` (site, building, tower, floor, unit/zone; floor level words) and `ROAD_PACK` (layers with `thicknessM`: subgrade 0.5, gsb 0.2, wmm 0.25, dbm 0.05, bc 0.04) in `packages/shared/src/verticals.ts`.
- Alignment and site boundary: `SpatialService` (`apps/api/src/spatial/spatial.service.ts`), `GET/PUT /projects/:id/spatial`.
- Road coverage: `coverageOf`, `coveredRanges` (`apps/api/src/progress/chainage.ts`), `ProgressService.linear` (`progress.service.ts:439`), lanes via `lanesOf`.
- Roll-up: `rollUp` (`apps/api/src/progress/rollup.ts:49`), `ProgressService.locations` (`progress.service.ts:289`), `plannedFractionAt`, `latestAiEstimates` (`apps/api/src/observations/ai-estimate.ts`).
- Web: progress colour scale `apps/web/src/features/project/progress-colors.ts`, `StackView` and `Legend`, `MapView` (`apps/web/src/components/map/MapView.tsx`, Terrarium tiles), site boundary polygon drawing in `SiteMap.tsx:123-168`, `useLabels`, `Drawer` (`components/overlay.tsx`), `RecordProgressDrawer` (`initialLocationId`), `RecordThreadDrawer` (`?thread=`), theme tokens in `apps/web/src/styles.css`.
- Module template: `apps/api/src/spatial/*` (controller with `@Permission`, `ProjectAccessService.get`, tenant filter on every query, `parseInput` with zod).

Gaps found:
- `progress/locations?asOf` moves only planned; achieved ignores `work_date` (`progress.service.ts:300`). `progress/linear` has no `asOf`.
- No endpoint gives everything about one node (activities, observations, hindrances have no node filter).
- No documents module (no documents tab in Phase A).
- Router has no lazy routes and no full-screen layout.
- `RoadMap.tsx:24-25` hardcodes colours instead of `progress-colors.ts` (fix along the way).
- No visual (screenshot) tests exist yet.

## Docs first

- `docs/domain-model.md`: glossary terms **3D space**, **node shape**, **cross-section template**, **model timeline**; rewrite section 18 for Phase A (shapes per node, source generated | dxf | ifc).
- `docs/adr/0027-3d-space.md`: three.js via react-three-fiber, procedural geometry from stored shapes, local metre frame, timeline served as frames, shader colouring for roads.
- `docs/shortcuts.md` (+ `backlog-shortcuts.md`): one cross-section template per alignment (no variation by chainage); structures not drawn; AI estimate not replayed in timeline (latest only); no documents tab; units and zones under a floor not shaped (floor is the smallest shape).
- Vertical words: add to `VerticalPack` a `space` config: `{ kind: "stack", column: "tower", level: "floor", groundLevel: "Ground" }` or `{ kind: "corridor" }`. No vertical words in core logic.

## Data model (one migration, `0040_node_shapes.sql` via `npm run db:generate`)

- `node_shapes`: `tenant_id`, `project_id`, `node_id` (unique, fk location_nodes), `source` (`generated` | `dxf` | `ifc`), `footprint geometry(Polygon,4326)` (null = inherit parent), `base_elevation_m numeric`, `height_m numeric`, `created_at`, `updated_at`. Tower rows hold the footprint; floor rows hold elevation and height.
- `cross_sections`: `tenant_id`, `project_id`, `alignment_id` (unique), `carriageway_width_m`, `median_width_m`, `shoulder_width_m`, `layers jsonb` (`[{ layer, thicknessM }]`, defaults from pack `thicknessM`).
- Zod contracts and types in `packages/shared` (`contracts.ts`): building massing input, cross-section input, model, timeline, node summary.

## API: new `space` module (`apps/api/src/space/`)

Permissions: view = `locations:view` + `progress:view`; edit = `locations:edit`. Money fields under `@Redact`.

- `GET /projects/:id/space` - model: vertical, origin (site centroid), site boundary, node tree with shapes (floors resolved to elevation and height), alignment geometry with chainage, cross-section, terrain bounds.
- `PUT /projects/:id/space/buildings/:nodeId` - questionnaire: footprint polygon, typical floor height, ground floor height, basement floor height, ground level node. Service regenerates `generated` rows for the tower and its floors in sort order; never touches `dxf`/`ifc` rows.
- `PUT /projects/:id/space/cross-section` - road template.
- `GET /projects/:id/space/timeline` - frames at each month end from the first planned or recorded date to max(today, plan finish), plus today:
  - buildings: per node `percent`, `plannedPercent` (reuse `rollUp`, filter entries by `work_date <= frame`);
  - roads: per layer and lane, covered ranges (reuse `coveredRanges`, entries with `work_date <= frame`, applied in `seq` order) and planned ranges;
  - latest AI figures once (not per frame).
  One request; the slider is instant on the client.
- `GET /projects/:id/space/nodes/:nodeId` - node summary for the panel, all filtered by the node subtree (`path <@`): progress (reported, planned, AI, variance), BOQ allocations (item, unit, allocated, done, left, value), schedule activities through `activity_allocations` (dates, float, delay, critical), open observations (count and latest few), hindrances, task and comment counts.
- Fix `progress/locations?asOf` so achieved also respects `work_date <= asOf`, and add `asOf` to `progress/linear`; share the filter with the timeline.
- Register in `apps/api/src/app.module.ts`.

## Web: `apps/web/src/features/space/`

Dependencies: `three`, `@react-three/fiber` (v9, React 19), `@react-three/drei`, `@react-three/postprocessing`, `postprocessing`, `three-mesh-bvh`, `@types/three`.

- Route `/projects/$projectId/space` in `router.tsx`, lazy (`lazyRouteComponent`) so three.js loads only here. Canvas fills the main area edge to edge; an immersive toggle hides the sidebar (Fullscreen API). Nav entry in `components/project-nav.ts` (icon `Box`). Search params: `node`, `mode`, `at`, `view`, `explode`, `layers`.
- Entry points: click a tower in `StackView` (opens space focused on it), "Open in 3D" on the overview `SpatialCard` and in `RoadMap`.
- Pure geometry (unit tested, no three.js inside): `geometry/frame.ts` (lon/lat to local east-north-up metres), `geometry/massing.ts` (floors to prisms), `geometry/corridor.ts` (sweep cross-section along alignment, one ribbon per layer and lane, `u` = chainage), `geometry/coverage-texture.ts` (ranges to a 1D `Uint8Array` per layer and lane), `geometry/terrain.ts` (Terrarium RGB to heights), `labels/layout.ts` (non-overlapping label placement).
- Scene: `Scene.tsx` (Canvas `frameloop="demand"`, studio Environment, soft key light, ContactShadows, N8AO, Outline on hover and selection), `CameraRig.tsx` (drei CameraControls, eased fly-to, presets 3D, top, south, east, view cube), `Building.tsx` (extruded floor meshes, drei Edges for the CAD-shaded look, explode animation, isolate on double-click), `RoadCorridor.tsx` (layer ribbons, ShaderMaterial reading the coverage texture, vertical exaggeration, peel animation, layer toggles, chainage ruler and markers, fly-along), `Terrain.tsx` (height mesh from Terrarium tiles already used by `MapView`, neutral ground with soft grid by default, satellite toggle), `Labels.tsx` (pill labels in theme, fade with distance, no overlap).
- Chrome: `Breadcrumbs.tsx` (Site > Tower 1 > Floor 3), `ModeSwitch.tsx` (progress, variance, schedule status, AI vs reported), `TimeSlider.tsx` (play, pause, scrub by month, "today" marker, planned vs achieved), `NodePanel.tsx` (slides in beside selection; tabs Progress, BOQ, Schedule, Photon, Tasks; actions Record progress via `RecordProgressDrawer`, Comment via `RecordThreadDrawer`, Task), `SectionSlicer.tsx` (road cut: layer stack at a chainage), `SpaceTable.tsx` (accessible table of all nodes and figures), `Legend` reuse.
- Setup wizard (empty state "Build your model in 1 minute"): `BuildingSetup.tsx` draws the footprint on `MapView` (extract polygon drawing from `SiteMap.tsx` into `components/map/draw-polygon.ts` and use it in both), then floor heights and ground level with a live 3D preview; `RoadSetup.tsx` edits the cross-section with a live section drawing.
- Colours: extend `progress-colors.ts` with variance, schedule and AI scales; move the amber "behind" colour to a token in `styles.css`; make `RoadMap.tsx` use the shared scale.
- Data hooks with TanStack Query: `["space", projectId]`, `["space-timeline", projectId]`, `["space-node", projectId, nodeId]`; invalidate on progress record.

## UX acceptance bar

60 fps on a mid laptop; animated, eased transitions everywhere; theme colours only; labels never overlap; panel numbers equal the progress, BOQ and schedule screens; keyboard shortcuts (1-4 views, E explode, Space play, Esc back); touch gestures; no blank canvas (skeleton while loading); colour never the only signal (table view and labels); pixel-level review of every state before done.

## Seed and demo

- `npm run db:seed`: give the demo building tower a footprint and generated floor shapes, and the demo road a cross-section, so the 3D space works out of the box.
- `docs/demo-script.md`: add the 3D walkthrough (tower explode, floor panel, time slider replay, road layer peel and section cut).

## Order of work

1. Docs: glossary, ADR 0027, shortcuts, pack `space` config.
2. API: migration, `space` module, asOf fixes, timeline, node summary, API tests.
3. Web foundation: deps, lazy route, nav, scene, camera, building massing from seeded shapes.
4. Building wizard with shared polygon drawing.
5. Road corridor, coverage shader, cross-section wizard, section slicer, terrain.
6. Panel, modes, time slider, labels, breadcrumbs, table view, polish pass.
7. Seed, demo script, e2e and screenshot tests, full visual review.

## Parallel execution (master plus agents)

The master (me) writes no code.
The master briefs agents, owns contracts, reviews diffs, merges, runs `npm run check` after every merge, and does the visual review.
Every agent works in its own git worktree (`isolation: "worktree"`), branched from `space-phase-a` (created from `main`, currently clean at `355ff72`).
Machine: 12 cores, 18 GB RAM, and an earlier background task was killed for low memory, so at most 4 agents run at once.

### Rules that make parallel work safe

- **File ownership:** each agent owns a fixed set of files; touching anything else is a change request to the master.
- **Hotspot files are edited only in Wave 0:** `package.json` files and `package-lock.json`, `apps/api/src/db/schema.ts`, migrations, `apps/api/src/app.module.ts`, `apps/web/src/router.tsx`, `apps/web/src/components/project-nav.ts`, `packages/shared/src/index.ts`, `packages/shared/src/verticals.ts`.
- **Contract freeze:** all request and response shapes live in one new file, `packages/shared/src/space.ts`, frozen at the end of Wave 0. A later change goes through the master, is applied on `space-phase-a`, and every running agent rebases.
- **Fixtures unblock the web:** Wave 0 ships typed sample responses (`apps/web/src/features/space/fixtures/` with a seeded building and road model, timeline and node summary). Web agents build against fixtures and never wait for the API.
- **Stub-then-fill:** Wave 0 creates every new file the API module and the web feature need, as typed stubs (API returns 501, functions throw "not implemented"). Agents fill files they own; nobody adds module registrations or routes.
- **Isolated test resources per agent:** `TEST_DATABASE_NAME=pmis_test_<agent>`; for e2e, own `E2E_API_PORT`, `E2E_WEB_PORT`, `E2E_DATABASE=pmis_<agent>_e2e`, `E2E_BUCKET=pmis-<agent>-e2e`. Docker services are shared.
- **Done means:** `npm run check` green in the worktree, own tests added, no em dashes, labels through `useLabels`, tenant filter on every query. Master reviews, then merges in the order below.

### How every agent works: Matt Pocock `/implement`

`/implement` has `disable-model-invocation: true`, so agents cannot call it as a skill.
Each brief therefore embeds its steps verbatim, and agents call the skills it names (`tdd`, `code-review`), which they can invoke:

1. Implement the work in the brief (the brief is the spec: owned files, contract, acceptance checks from this plan).
2. Use `/tdd` at the pre-agreed seams below: one seam, one failing test, minimal code, repeat. No tests on internals or at seams not listed.
3. Run typecheck regularly, single test files regularly, and the full suite (`npm run check`) once at the end.
4. Run `/code-review` on the work since the branch point, fix findings.
5. Commit to the agent's own worktree branch (no Co-Authored-By trailer, per CLAUDE.md). The master merges into `space-phase-a`.

The `/tdd` skill requires seams agreed with the user before any test.
Agents cannot ask the product owner, so the seams are agreed now, in this plan:

| Agent | Agreed seams (tests live here only) |
|---|---|
| F1 | Contracts: every fixture parses against its zod schema in `space.ts` (fixtures and contracts can never drift); migration applies on a fresh test DB |
| A1 | HTTP: `GET progress/locations?asOf` (achieved respects `work_date`), `GET progress/linear?asOf` (coverage with range corrections in `seq` order) |
| A2 | HTTP: `GET /space`, `PUT /space/buildings/:nodeId` (regenerates only `generated` rows, basements below ground), `PUT /space/cross-section`; tenant isolation |
| A3 | HTTP: `GET /space/nodes/:nodeId` (subtree sums equal allocation totals, money redacted without tag, tenant isolation) |
| A4 | HTTP: `GET /space/timeline` (a frame equals `progress/locations?asOf` and `progress/linear?asOf` for the same date) |
| S1 | After `db:seed`, `GET /space` returns shapes for the demo tower and road |
| W1 | Pure exports: `toLocal`, `buildMassing`, `sweepCorridor`, `coverageTexture`, `decodeTerrarium`, `layoutLabels` |
| W2 | Pure view-model: `floorAppearance(node, mode, frame)`, `explodeOffsets`, `cameraPreset` (rendering itself is proven by Q1 screenshots) |
| W3 | Pure: polygon drawing state (clicks to polygon, close, undo), wizard answers to `BuildingInput` and `CrossSectionInput`; existing `e2e/maps.spec.ts` boundary drawing stays green |
| W4 | Pure: `colorFor(mode, figures, settings)` for all four modes, panel rows from a node summary; existing map and overview e2e stay green |
| W5 | Pure view-model: layer peel offsets, section-cut stack at a chainage, fly-along camera path (rendering proven by Q1) |
| W6 | Pure: URL search params parse and serialise, `frameAt(timeline, date)`; behaviour proven by Q1 |
| Q1 | E2E only: `e2e/space.spec.ts` flows and `toHaveScreenshot` at fixed presets |
| F2, Q2 | Docs, no tests |

### Wave 0 - foundation (2 agents in parallel, blocks everything)

- **F1 Foundation (code):**
  - shared `space.ts` (zod + types for model, building input, cross-section input, timeline, node summary);
  - pack `space` config in `verticals.ts`;
  - `node_shapes` and `cross_sections` in `schema.ts` + migration `0040`;
  - `apps/api/src/space/` module with three stub controller and service pairs (`model`, `timeline`, `node`), registered in `app.module.ts`;
  - web deps installed (three, r3f, drei, postprocessing, three-mesh-bvh, @types/three);
  - lazy route `/projects/$projectId/space`, nav entry, `SpacePage` shell;
  - stub files for every web module listed under Web;
  - fixtures.
- **F2 Docs:** glossary terms and section 18 in `domain-model.md`, ADR 0027, shortcuts and backlog entries. Owns only `docs/`.
- Gate: master reviews contracts against this plan, merges F1 then F2, freezes the contract.

### Wave 1 - independent work (8 agents, run 4 at a time, highest priority first)

| Agent | Owns | Blocked by |
|---|---|---|
| A1 As-of fix | `apps/api/src/progress/*` (achieved filter for `locations`, `asOf` on `linear`, exported `entriesAsOf` helper), tests | F1 |
| W1 Geometry | `features/space/geometry/*`, `features/space/labels/layout.ts`, unit tests | F1 |
| A2 Model API | `space/model.controller.ts`, `space/model.service.ts`, tests | F1 |
| W2 Scene and building | `Scene.tsx`, `CameraRig.tsx`, `Building.tsx`, `Labels.tsx`, view cube and presets | F1 (uses W1 signatures; real geometry once W1 merges) |
| A3 Node summary API | `space/node.controller.ts`, `space/node.service.ts`, tests | F1 |
| W4 Panel and chrome | `features/space/ui/*` (NodePanel, Breadcrumbs, ModeSwitch, TimeSlider, SpaceTable, Legend use), `progress-colors.ts`, `styles.css` token, `RoadMap.tsx` colour fix and "Open in 3D", `StackView.tsx` tower click, `ProjectOverviewPage.tsx` link | F1 |
| W3 Setup wizards | `components/map/draw-polygon.ts`, `SiteMap.tsx` (switch to shared drawing), `features/space/setup/*` | F1 |
| S1 Seed | seed file: tower footprint, generated floor shapes, road cross-section | F1 |

Start order: A1, W1, A2, W2 first (critical path); then A3, W4, W3, S1 as slots free.

### Wave 2 - work that needs Wave 1 (3 agents)

| Agent | Owns | Blocked by |
|---|---|---|
| A4 Timeline API | `space/timeline.controller.ts`, `space/timeline.service.ts`, tests (frame equals `asOf` endpoints) | A1 |
| W5 Road corridor | `RoadCorridor.tsx`, coverage shader, `Terrain.tsx`, `SectionSlicer.tsx`, fly-along | W1, W2 |
| W6 Integration | `SpacePage.tsx`, `features/space/hooks/*`: real API hooks replace fixtures, timeline drives colours, selection to panel, URL params, keyboard shortcuts, wizard live preview, empty state, record progress and comment actions | W2, W3, W4, A2, A3 (A4 and W5 plug in when merged) |

### Wave 3 - proof and polish (2 agents, then master)

- **Q1 E2E:** `e2e/space.spec.ts`, terrain tile fixtures via `page.route`, Playwright config for software WebGL and `toHaveScreenshot`. Blocked by W5, W6, A4, S1.
- **Q2 Demo:** `docs/demo-script.md` 3D walkthrough. Blocked by S1, W6.
- **Master:** full visual review at 1440x900 and on a tablet viewport, with polish items sent back to the owning agents; final `npm run check` and `npm run e2e`.

### Critical path

F1, then W1 and W2, then W5, then W6, then Q1.
A parallel API chain (A1, then A4) must land before W6 finishes the slider.
Everything else floats.

### Merge order into `space-phase-a`

F1, F2, A1, W1, A2, A3, S1, W2, W3, W4, A4, W5, W6, Q1, Q2.
Master runs `npm run check` after each merge; a red check goes back to the agent that broke it.
`space-phase-a` merges to `main` only when the product owner asks.

## Verification

- `npm run check` passes (lint, typecheck, unit and API tests).
- API tests (`apps/api`): tenant isolation on all `space` endpoints; generated rows regenerate without touching `dxf`/`ifc` rows; timeline frame equals `progress/locations?asOf` for the same date; road frame coverage equals `progress/linear?asOf`; range corrections replay in `seq` order; node summary sums equal allocation totals; redaction hides money for roles without the tag.
- Web unit tests (Vitest): frame conversion, massing elevations with basements, corridor vertex chainage mapping, coverage texture from ranges with corrections, label layout without overlap.
- E2E `e2e/space.spec.ts` (`npm run e2e`): building - draw footprint, answer questions, canvas `data-ready`, click floor, panel figures match the overview widget, record progress from the panel and see the colour change, scrub slider; road - set cross-section, toggle and peel layers, section cut shows layer status, slider replays coverage. Terrain tiles served from a fixture via `page.route` for stability.
- Screenshot tests (`toHaveScreenshot`) at fixed camera presets for building and road, Chrome launched with software WebGL (`--use-angle=swiftshader`) for stable pixels.
- Manual: `npm run dev`, open seeded projects, review every state at 1440x900 and on a tablet viewport.

## Decisions taken during the build

- CAD phases are named H1 (2D DWG/DXF) and H2 (IFC) to match `docs/backlog-shortcuts.md`; "B1/B2" there are Settings items.
- Lanes for coverage are `lhs` and `rhs` only (as `lanesOf` returns); work on `both` counts on both lanes. The median is drawn as a neutral strip from the cross-section's median width and carries no coverage in Phase A.
- Contract frozen after Wave 0 (`packages/shared/src/space.ts` at the F1 merge). Accepted F1 deviations: level words instead of floor words in building input and massing (`groundLevelHeightM`, `typicalLevelHeightM`, `belowGroundLevelHeightM`, `LevelPrism`, `columnId`); metres as numbers, quantities and money as decimal strings; nullable `origin` and `bounds` for the empty state; `carriagewayWidthM` is per lane side; `hasPlan` on the timeline; node summary money as `amount` and `rate` under the existing allocation redaction; `slackDays`; counts as `openTasks` and `comments`.
- Node summary permissions: the route checks `progress:view`; the service returns `allocations` only with `boq:view` and `activities` only with `schedule:view` (empty arrays otherwise, checked with `can(ctx.access, ...)`), so the panel never shows more than the role sees elsewhere.
- Controllers are final after Wave 0; API agents fill services only. Shape and cross-section rows are checked against the node or alignment's project and tenant in the service.
- Ownership change for Wave 1: W2 owns `progress-colors.ts` (adds `colorFor(mode, figures, settings)`), the amber "behind" token in `styles.css`, and `SpacePage.tsx` (wires fixtures into the scene). W4 keeps the panel, chrome, `RoadMap.tsx`, `StackView.tsx` and `ProjectOverviewPage.tsx`, and uses `colorFor`; its seam is panel rows only. W3 and W4 may preview their components in `SpacePage.tsx` locally but never commit it. W6 takes `SpacePage.tsx` over in Wave 2.
- Every agent first fast-forwards its worktree to `space-phase-a` (worktrees start from `main`) and runs `npm install`.
- A1 helper names (use these, not `entriesAsOf`): `apps/api/src/progress/as-of.ts` exports `workDoneBy`, `loadProgressHistory`, `progressAsOf`, `toRangeEntry`, `DatedEntry`.
- Follow-ups for a cleanup agent after Wave 2: `apps/api/src/schedule/forecast.service.ts:104` should use `workDoneBy`; verify `recordAiAccepted` refuses future work dates (a timeline frame at today must equal the no-`asOf` result).
- A2 accepted choices: a column whose own shape is `dxf` or `ifc` refuses the building questions with 409; cross-section layers must be in pack order bottom up; an alignment without a line is returned as `alignment: null` while `crossSection` may still be set (web must not assume one implies the other); a MultiPolygon site returns `site: null` but still counts for origin and bounds.
- More cleanup follow-ups: share the "first alignment by name" query (4 places) and the duplicated `json`/`num` helpers.
- A3 gates in the node summary, accepted: allocations need `boq:view`, activities `schedule:view`, observations `observations:view` (else `{open: 0, latest: []}`), hindrances `periods:view`, comments count `locations:view`, open tasks all tasks only with `tasks:view` and `locations:view` (else the caller's own). The panel must show these as "not available for your role", not as zero work.
- `leftQuantity` may be negative when work exceeds the allocation; the panel shows it as an overrun. Observations are placed by their own location, as in the review queue.
- Cleanup follow-up: export a subtree-scoped baseline plan loader and a node-progress function from `apps/api/src/progress/*`, used by both `progress/locations` and the node summary (A3 copied the SQL and formatting); share the hindrance query with the project home.
- W2 merged. `Scene` takes a resolved `frame` and `ai` (caller uses `frameAt`), controlled `selectedId`/`isolatedId`, `view` plus `reframe`, `data-testid="space-canvas"` with `data-ready`. Colours via `colorFor`, `legendFor(mode, settings, L)`.
- Master visual review notes for the polish pass: make below-ground levels read as below grade (ground cut or translucent ground around the footprint); the code badge (F09) beside "Floor 9" is redundant, show one; words without label keys ("Not started", "Done", "On plan") need label keys; building fixture AI variance sign is wrong (should be reported minus AI, +12 on Floor 4).
- W3 merged: `BuildingSetup` and `RoadSetup` are self-contained cards with `onDone(model)`, `onCancel` and a `preview` render prop for W6's live 3D preview.
- Polish and cleanup items from W3: register label keys carriageway, median, shoulder, footprint, alignment in `packages/shared/src/labels.ts`; ground-level default should prefer an exact match of the pack word before a contains match ("Underground parking"); reuse `StatTile`/`Field`/`ErrorNote` instead of local copies; offer "Back to the outline" from an error code, not by matching message text; sidebar nav bottom items are clipped behind the footer fade at 1440x900 (existing issue, fix along the way); `boq-tree.test.ts` 10,000-row budget times out under parallel load (flaky, fix).
- Load flakiness: with 4 agents testing at once, 11 API tests (home, home-screens, dashboards, billing, boq-tree) hit the 30 s timeout; alone they pass (40/40). Cleanup agent: find why these are slow (shared seed setup per test?) and make them robust under load rather than raising timeouts blindly.
- W4 merged: `NodePanel` (absolute right, parent must be `relative`, keep mounted and flip `open`), `Breadcrumbs` with `trailOf`, `ModeSwitch` with `legend` prop, `TimeSlider` (frames, at, today, playing) with `TimelineSummary`, `SpaceTable` with `spaceTableRows`, `OpenIn3dLink`. `StackView` now needs `projectId`.
- W6 also owns: fixtures (fix AI variance sign: reported minus AI), `features/collaboration/tasks-ui.tsx` (optional `entityType`/`entityId` on `NewTaskModal` so a task from the panel links to the location), keeping the `thread` search param in `parseSpaceSearch`, invalidating `spaceKeys.nodes` and the timeline after progress is recorded, and the tablet layout (slider and mode switch left of the panel).
- Master review of the panel: the breadcrumb shows both in the top bar and in the panel header; keep one (top bar) in the polish pass.
- A4 merged: frames at each month end from the earlier of the baseline's first planned start and the first work date, to the later of today and the plan finish, plus today; empty project gives one frame at today with null percents. Road planned stretch = from-chainage over the planned share of the allocation, per lane of its side; layerless ranged allocations (structures) get no lane in the timeline. Shared helpers now in `apps/api/src/progress/node-progress.ts` (`loadActiveBaselinePlan`, `plannedValueByAllocation`, `rollUpProgress`) and `chainage.ts` (`union`, `allocationCoverage`).
- Cleanup follow-ups from A4: switch A3's `node.service.ts` to `plannedValueByAllocation` and `rollUpProgress` and add a subtree-scoped plan loader; add a timeline performance guard test (500-node building, 40 km road under about 1 s); `prettier --check` flags 19 files (not run by `npm run check`): format them and consider adding prettier to `npm run check`.
- W5 merged: new `Scene` props `exaggeration` (20), `terrain`, `satellite`, `showPlanned`, `section`/`onSectionChange`, `flying`/`onFlyingChange`, `flySpeed`; for roads `explode` is the peel factor and `layers` the visible layers; `data-terrain` reports terrain state. Q1 must serve terrain tiles from fixtures (browser logs "Failed to load resource" on any network error).
- Master visual review of the road (polish agent W5b): (1) the overview is a hairline in a large terrain: open on a closer oblique view along the road and keep the ribbons at a readable minimum screen width when zoomed out, so the sandwich reads from the first frame; (2) the hairpin near 2+000 folds ribbons over each other and the BC band appears detached beside the loop: clip or bevel inner edges on tight bends (pays part of shortcut 111); (3) chainage and stretch pills crowd at overview distance; (4) top-right controls are plain pills ("Toggle WMM"): W6 replaces them with layer chips, the shared look must match the building controls.
- S1 merged: seeded WFR-01 has 2 towers of Floor 1-12 (no basement or ground level, first level is ground), 40 x 22 m footprints in a row; SH-17 has the cross-section (7 / 1.5 / 1.5 m, pack thicknesses) and one seeded range correction last month (300 m of a layer being laid, relaid today). Q1 and Q2 must expect the seeded shapes, not the fixtures. Known side effect: for last month the measurement book shows more measured than done on that allocation (quality rework story).
- Cleanup follow-up: move the level height defaults (3.6 / 3.0 / 3.3) into `packages/shared` and use them in the seed and in `setup/answers.ts`.
- W5b merged (verified: web lint, typecheck, 233 web tests green). Road overview now opens along the road with the sandwich readable. Remaining for V1: the U-turn near 2+000 in the seeded alignment is still busy when peeled; labels clip at the viewport edge in the opening view.
- W6 extra edits approved: `components/immersive.ts` store with a small `AppShell.tsx` change to hide the sidebar when immersive; `RecordProgressDrawer` invalidates `space`, `space-timeline`, `space-node`. W6 also fixes the TimeSlider first-month label overlap.
- C1 merged: shared `loadActiveBaselinePlan(..., { subtreeOf })`, `openHindrances`, `projectAlignment`, `common/row-values.ts`; future work dates refused on every write path; timeline budget test; slow tests fixed at the cause (projects list and portfolio queries, boq-tree fixture archived, test DB with `synchronous_commit = off`). Behaviour change: `progress/linear` and the projects list pick the first alignment by name, then require a line (only matters with two alignments, which the API never creates).
