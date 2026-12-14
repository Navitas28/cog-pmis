# 3D project space - discussion (no code)

## Context

Today a tower shows as a flat stack of floor bars (progress by tower widget).
Earlier we discussed importing CAD to get a 3D view like the wireframe/progress-3D screenshot.
The product owner wants to go further: click a building, enter a 3D space, open each floor, and see everything about it there (BOQ materials, schedule, progress, details).
Geometry sources in mind: CAD, a picture, or later a short questionnaire that builds the shape.
`docs/domain-model.md` section 18 already says: for buildings the CAD/BIM model is primary, and CAD layers and zones map to location nodes.
This note sharpens that idea into a recommendation.

## Core idea: the 3D model is a view of the location tree, never a second source of truth

- Everything already hangs off location nodes: BOQ allocations, schedule activities, progress entries, Photon observations, tasks, documents, hindrances.
- The 3D model only gives each node a shape (footprint, base elevation, height, or a mesh).
- Click a shape = select a node = open the same node panel the app already knows how to fill.
- So the 3D work is mostly geometry plus a viewer, not new business logic.

## Recommended geometry sources, flipped order

The questionnaire is the easiest and most reliable source, not the hardest one.
CAD is second, a picture is third.

1. **Massing from the tree (Phase A).**
   The tree already knows Tower 1 has Floors 0-9.
   The user draws the tower footprint on the map (MapLibre already in the stack) and answers 3-4 questions: typical floor height, basements, podium, roof.
   The system generates stacked floor boxes.
   This alone gives the second screenshot, with zero CAD.
2. **CAD import (Phase B), 2D first, 3D as an option.**
   Customers hold mostly 2D AutoCAD drawings, so 2D leads; IFC stays available for the few with BIM models.
   - **H1, 2D plans (DWG or DXF):** the user uploads DWG or DXF as they have it; DWG is converted to DXF server-side in a background job, so nobody has to export anything.
     One plan per floor (or one typical plan applied to a range of floors).
     The user picks the units and two reference points (for example grid A1 and D4) so every floor lines up on the same origin.
     Closed polylines and hatches become zones; room or flat names from text labels become zone names.
     The mapping screen links layers and zones to nodes; unmapped stays reference only.
     The plan lines are also drawn on the floor slab in 3D, so a floor opened in the 3D space shows its real plan, not a blank box.
   - **H2, 3D models (IFC), optional:** storeys map to floor nodes automatically, spaces map to zones, elements carry quantities.
     IFC can even create the location tree, which ties into project import (ADR 0026).
   - Both paths end in the same node shape plus model mapping, so the 3D space does not care where a shape came from.
   - Road drawings (plan and profile, typical cross-section) in 2D can later prefill the alignment and the cross-section template.

3. **Picture (Phase C, assist only).**
   A photo or elevation drawing cannot give reliable engineering geometry.
   AI reads it to prefill the questionnaire (floor count, rough footprint, podium yes/no); the user confirms.
   Drone photogrammetry mesh (Photon territory) is the real "from pictures" path later.

About Claude's Blender-style skills: they generate geometry from code and parameters.
That is the same idea as massing.
We generate geometry deterministically on our side; AI only fills parameters.
No LLM producing meshes at runtime.

## What the 3D space shows

Drill-down: site map -> building massing -> isolated or exploded floor -> zone (or CAD plan on that floor) -> element (IFC only).

Side panel for the selected node, reusing existing data:
- Progress: reported, planned, AI estimate, variance (same colours and legend as the bar widget).
- BOQ: items and materials allocated to this node, quantities done and left.
- Schedule: activities on this node, dates, float, delays.
- Photon observations, photos, tasks, comments, documents, hindrances.

Colour modes: progress, variance, schedule status, AI vs reported.
Time slider ("4D"): replay planned vs achieved over the schedule dates.
This is the biggest demo moment and needs no extra data.

Quick actions from 3D: record progress, raise task, add comment.
Heavy editing (BOQ, schedule) stays in grids; 3D is a navigator and reader, not a replacement for tables.

## Roads: the layered corridor (first-class, not an afterthought)

A road is a sandwich: subgrade, GSB, WMM, DBM, BC, per side (left, right, median), along chainage.
The app already computes coverage per layer from ranges and corrections (ADR 0018), so the data exists.

- **Shape from questions, no CAD needed:** alignment from GIS (already there) plus a cross-section template: carriageway width, lanes, shoulders, median, and layer thicknesses (prefilled from typical MoRTH values, user edits).
- **Corridor view:** the road drawn as stacked layer slabs along the alignment, draped on terrain (Terrarium tiles already used, ADR 0009), with vertical exaggeration so thin layers read clearly.
- **Peel layers:** explode the sandwich vertically, or toggle each layer; each layer strip is coloured by its own coverage, so "WMM done to 12+800, DBM only to 9+400" is visible at a glance.
- **Cross-section slicer:** drag a cut along the chainage ruler; a panel shows the layer stack at that point, each layer with status, date laid, test results, observations.
- **Fly-along camera:** play the camera down the alignment; chainage markers float above.
- **Structures:** culverts, bridges, junctions as nodes with their own shapes and panels.
- **Time slider:** watch layers build up over the schedule, planned vs achieved.
- **Later:** import corridor models (LandXML, Civil 3D) when customers have them.

## UX quality bar: this must look fantastic

Objective is maximum functionality and maximum UX together.
Concrete bar, so "fantastic" is testable:

- **Look:** follows the app theme (white, violet accent, pastel progress scale). Soft studio lighting, ambient occlusion, soft ground shadows, crisp edge lines on top of shaded volumes (the "CAD shaded" look), selection outline glow.
- **Motion:** every transition animated and eased: camera fly-to on select, floors sliding apart on explode, layers peeling, colour changes blending. Nothing jumps.
- **Labels:** clean pill labels (like screenshot 2) that never overlap, fade with distance, and pin to the selected item.
- **Interaction:** hover highlights and shows a mini tooltip; click selects and opens the panel; double-click isolates; breadcrumbs (Site > Tower 1 > Floor 3 > Zone B) to step back; view cube with presets (3D, top, south, east); keyboard shortcuts; touch gestures on tablets for site use.
- **Panel:** slides in beside the scene, never covers the selection; tabs for progress, BOQ, schedule, photos, tasks; numbers match every other screen exactly.
- **Performance:** 60 fps on a mid laptop, instanced geometry, progressive loading with skeleton states, no blank canvas ever.
- **Empty states:** a project without a shape yet shows a guided "build your model in 1 minute" flow, not an error.
- **Accessibility:** every 3D fact also reachable as a table; colour scale also uses pattern or label, not colour alone.
- **Review:** pixel-level visual check on every screen and state before calling a phase done, plus screenshot tests in Playwright.

## Technical direction (for when we build)

- Engine: three.js through react-three-fiber (fits our React stack), with drei (CameraControls, Edges, Html labels, ContactShadows, Environment), postprocessing (N8AO ambient occlusion, outline on selection), three-mesh-bvh for fast picking. Lazy-loaded route so the rest of the app stays light.
- Not chosen: Cesium (heavy, less control over the look), deck.gl (strong for data layers, weak for exploded floors and interiors), three.js inside a MapLibre custom layer (camera and post effects fight the map). MapLibre stays for the 2D site map and for drawing footprints.
- Geometry is procedural on the client from stored parameters, not stored meshes: floors = footprint polygon extruded per floor height; road = cross-section profile swept along the alignment, one ribbon per layer and side.
- Road coverage colouring: a small 1D texture per layer indexed by chainage, filled from the coverage ranges, read by a shader; a 40 km road stays one mesh per layer and recolours instantly as the time slider moves.
- Terrain: decode the Terrarium tiles we already use into a height mesh around the project; satellite or base map tile as its texture.
- Coordinates: local east-north-up metres around a project origin, converted from lon/lat.
- CAD: dxf-parser for DXF; DWG to DXF converted server-side (ODA File Converter or LibreDWG, licence to be checked in the ADR); @thatopen/components (web-ifc) for IFC. All end in the same node shape plus mapping.
- Performance: render on demand (frameloop "demand"), merged and instanced geometry, level of detail for long roads.
- Testing: Playwright screenshot tests with software WebGL, fixed camera and seed for stable images.
- Data: per node shape (footprint polygon in local metres, base elevation, height, source = generated | dxf | ifc); model asset (GLB or IFC stored as a document); model mapping (CAD layer, zone or IFC GUID -> node).
- Glossary first: massing model, node shape, model mapping.
- One ADR: 3D viewer and geometry sources.
- Vertical words stay in pack config ("floor", "tower" are labels, not code).

## Proposed phasing

- **A - 3D space for both verticals:** buildings (footprint + questions, stacked floors) and roads (alignment + cross-section template, layered corridor on terrain), node panel, colour modes, time slider, full UX bar above.
- **H1 - 2D CAD:** DWG or DXF per-floor plans, alignment by reference points, zone mapping, plan drawn on the floor slab.
- **H2 - 3D CAD (option):** IFC import with auto storey mapping and tree creation.
- **C - AI assist:** picture or drawing prefills the questionnaire; drone mesh overlay later.
- **Later:** guided shape designer beyond simple questions.

## Decisions so far

1. CAD: customers hold mostly 2D drawings. 2D (DWG and DXF) comes first; IFC is offered as an option.
2. Time slider (4D replay) is a must for the first demo.
3. Placement: a dedicated full-screen "3D" page per project (building or road), not squeezed into the existing map card.
   Entry points: the project map (click a tower or road), the progress-by-tower widget, and the project overview spatial widget.
   One viewer engine for both verticals, so the UX is consistent; vertical pack config says what to draw (stacked floors or layered corridor).

## Verification (when built)

- Seeded building project: draw footprint, answer questions, see 10 floors in 3D coloured by progress matching the bar widget.
- Click a floor: panel figures match BOQ, schedule and progress screens for the same node.
- Time slider at past period end matches that period snapshot.
- Playwright E2E on the 3D page plus visual check.
