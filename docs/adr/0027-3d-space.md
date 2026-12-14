# ADR 0027 - 3D space

Date: 2026-12-14. Status: accepted.

## Context

Today a tower shows as a flat stack of floor bars, and a road as coloured lines on the map.
Customers want to click a building, step into it floor by floor, and see progress, BOQ, schedule and observations in place; for roads, to see each pavement layer built up along the chainage.
Replaying planned against achieved over time (4D) is a must for the first demo.
The product discussion is in `docs/plans/3d-project-space.md`, and the build plan in `docs/plans/3d-space-phase-a.md`.

Customers hold mostly 2D AutoCAD drawings; few have BIM (IFC) models.
So Phase A builds shapes from the location tree and a few questions, and CAD import comes later (H1: DWG and DXF, H2: IFC, optional).
The 3D engine, the way geometry is stored and the way the timeline is served are expensive to change once screens and imports are built on them.

## Decision

- **The 3D space is a view of the location tree.**
  A shape belongs to a location node; selecting a shape selects the node.
  Figures come from the same services as every other screen (`rollUp`, coverage, allocations, activities, observations).
  No business rule lives in the viewer.
- **three.js through react-three-fiber.**
  `three`, `@react-three/fiber`, `@react-three/drei` (camera controls, edges, labels, contact shadows, environment), `@react-three/postprocessing` with `postprocessing` (ambient occlusion, selection outline) and `three-mesh-bvh` for fast picking.
  It fits our React stack, and gives full control over the look the UX bar asks for.
  The route `/projects/:projectId/space` is lazy, so three.js loads only there.
  The canvas renders on demand, not every frame.
- **Procedural geometry from stored shapes, not stored meshes.**
  - `node_shapes`: one row per location node with a footprint polygon (null means the parent's), a base elevation and a height in metres, and a source (`generated`, `dxf`, `ifc`).
    A tower row holds the footprint; floor rows hold elevation and height.
  - `cross_sections`: one row per alignment with carriageway, median and shoulder widths and the layers with their thicknesses (thicknesses default from the road pack; widths default to a two-lane road).
  - Both carry `tenant_id` and `project_id`, and every query filters by them.
  - The browser builds the meshes: floors are the footprint extruded per floor height; a road is the cross-section swept along the alignment, one ribbon per layer and lane.
  - The building questions regenerate only `generated` rows of the tower and its floors, in tree order, basements below ground; `dxf` and `ifc` rows are never touched.
- **What to draw comes from the vertical pack.**
  The pack's `space` config says a stack (column and level node types, and the ground level word) or a corridor.
  Core code holds no vertical words.
- **Local east-north-up frame in metres around a project origin.**
  Shapes are stored in WGS84 (PostGIS, as ADR 0009); the API gives the origin (the site centroid), and the browser converts lon/lat to local metres.
  This keeps float precision in the GPU and makes heights and widths plain metres.
- **The timeline is served as monthly frames in one request.**
  `GET /projects/:id/space/timeline` returns a frame at each month end from the first planned or recorded date to the later of today and the planned finish, plus today.
  Each frame holds achieved and planned percent per node, and covered and planned chainage ranges per layer and lane.
  A frame counts only progress entries with a work date up to the frame, with range corrections applied in recorded order, through the same filter as `progress/locations?asOf` and `progress/linear?asOf`, so a frame equals those endpoints for the same date.
  The latest AI estimates come once, not per frame.
  The slider then scrubs and plays on the client with no further request.
- **Road coverage is coloured in a shader.**
  Each layer and lane ribbon carries chainage as a texture coordinate, and a small 1D texture per layer and lane, filled from its covered ranges, says done or not along the chainage.
  A 40 km road stays one mesh per layer and lane and recolours instantly as the slider moves, by updating textures only.
- **Terrain from the Terrarium tiles the maps already use** (ADR 0009), decoded into a height mesh around the project.
  A neutral ground is the default; satellite imagery is a toggle.
- **Node summary in one request.**
  `GET /projects/:id/space/nodes/:nodeId` gives the panel's progress, BOQ allocations, activities, observations, hindrances for the node's subtree, and the open task and comment counts of the node itself, with money fields redacted by field visibility (ADR 0019).

## Alternatives rejected

- **Cesium:** a full globe engine, heavy to load, with little control over the studio look (lighting, outlines, ambient occlusion); we need a project-sized scene, not a globe.
- **deck.gl:** strong for large data layers on a map, weak for exploded floors, isolating a floor, section cuts and interior views.
- **three.js inside a MapLibre custom layer:** the map owns the camera and the render loop, so eased fly-to, explode animations and post effects fight it; MapLibre stays for the 2D map and for drawing footprints.
- **Unity or Unreal for the web:** large WebAssembly downloads, slow start, a second toolchain and language outside our TypeScript stack, and poor fit with React screens and tests.
- **Stored meshes (GLB) per node:** would need regenerating on every shape change and a separate path per source; parameters are small, editable and shared by all sources.

## Consequences

- The rest of the app stays light: three.js and its add-ons are in the lazy route's chunk only.
- The look and behaviour are proven by Playwright screenshot tests in Chrome with software WebGL (SwiftShader) at fixed camera presets, with terrain tiles served from fixtures.
- CAD import later writes the same records: H1 (DWG and DXF plans per floor) and H2 (IFC) write `node_shapes` with source `dxf` or `ifc` and a model mapping to nodes, so the viewer does not change.
- Shapes are only as rich as a footprint and a height: no zones under a floor, no structures, and one cross-section per alignment until CAD import (shortcuts 103 to 111).
- The timeline payload grows with months times nodes and with the number of ranges; for very long projects it may need paging by year.
- Every figure in the scene is also in a table view of all nodes, so colour and 3D are never the only way to read it.
