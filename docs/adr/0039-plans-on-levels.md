# ADR 0039 - Plans on levels: placement and reference points

Date: 2026-12-18.
Status: accepted (slices 5 and 6).
Amends ADR 0027 and ADR 0043.
Plan: `docs/plans/unified-cad-viewer.md`.

## Context

A drawing of a typical floor is made in its own units and coordinates, far from the project's frame, and often serves many levels.
To show it on the levels in the 3D space it must be scaled, turned and moved, the same way for every plan of a tower so they line up (backlog H1).

## Decision

- **A placement** puts one version of a design file on one or more levels of one tower: the drawing's unit (metres per unit), an optional clip box (one plan out of a sheet of several), the two reference points and the levels.
  One placement per file and tower; placing again replaces it.
  Tables `model_placements` and `model_placement_levels` (`provides_regions` is there for slice 6); both go with the file or the levels.
- **Reference points** belong to the tower (`reference_points`): a name such as "A1" and its east and north in metres from the project origin (`space-frame.ts`, moved to `@pmis/shared`).
  The first plan of a tower sets them, by a corner of the footprint or typed metres; every later plan only says where its own drawing has them, so every plan lines up on the same origin.
  A point that exists keeps its place; saying a different place is refused (409).
- **The transform** (`packages/shared/src/cad-placement.ts`) is a similarity from two point pairs with the scale locked to 1: the unit gives the size, the two points give rotation and move.
  If the distance between the points differs by more than 0.5% the placement is refused (422) with the unit that would agree, instead of stretching the plan.
  The server computes and stores it; the screen previews the same check with the same code.
- **Drawing coordinates** in a placement are those of the drawing document (offset already subtracted, ADR 0037), so a version derived again by the same converter keeps its placement.
- **Rights:** `locations` edit to place, `design` view to see files; allowed while the design is frozen, since it changes no design file.
  Refused on a project that is not drawn as stacked levels (a road).
  A version that is not approved may be placed, and shows a "Not approved" badge (product owner's proposed answer, to be confirmed).
- **Drawing in the scene:** `CadPlanLayer` draws the placed drawing's line batches in a group that scales, turns and moves it to the project's frame, a hair above the level's top, with depth testing, outside the picking structure of the building, and riding the level's explode lift.
  Plans show on an isolated level, or on every level with the Plans toggle (`plans` in the URL).
  The drawing loads once however many levels show it, and its GPU geometry is shared.
- **Screens:** the file page has a "Plan on levels" card (place, change, remove; the drawing is picked by clicking it, the tower's footprint corners are offered for the first points); the 3D view has the Plans toggle.

## Consequences

- A plan placed from V2 stays on V2 when V3 arrives; the card says V3 is newer and placing again uses it.
  Keeping a mapping across versions is slice 6.
- Holes in footprints (shortcut 110) and regions as shapes (107, 108) are not part of this slice.
- Drawing text is not drawn in the 3D scene; the plan is lines and fills.

## Slice 6: regions and model mapping

- **Regions** are the closed outlines the converter finds (ADR 0037) with the text inside as their label and a key that stays the same while the outline does.
  A layer has a role: rooms (`regions`), backdrop only (`reference`) or hidden.
  Without a saved choice a layer whose outlines are mostly named (three or more) is rooms.
  The pack says which node types may take a region (`space.regionTypes`, for buildings the unit and the zone).
- **Matching:** on each placed level the children of those types are matched to the region labels through a pattern per placement (`{label}`, `{level}`, `{levelcode}`); an exact name or code wins, else the only name that ends with it; ambiguous names and nodes claimed twice are left blank.
  The person confirms every match (`model_mappings`, per level).
- **Writing shapes:** saving writes `node_shapes` rows with source `dxf` and the placement as provenance: the outline through the placement and the shared frame into WGS84, the base and height of the level.
  `node_shapes` has a check that every non-generated shape has a placement; deleting the placement or its file deletes the shapes (cascade).
  The building questions only ever rewrite `generated` rows, so they leave these alone.
  One placement gives the regions of a level (partial unique index; a second is refused with 409).
- **Drawing:** a mapped node is a prism the level's height, coloured by the colour mode like any node, selectable, outlined like a level, riding the level's lift.
  It is drawn on an isolated level and on the level of a selected region, since a level is a solid volume otherwise.
  Its panel, table row and progress are the node's own.
- **New versions:** "Update to V3" moves a placement to the newest version with a prepared drawing, keeps the transform and applies the mapping again by region key.
  Mapped rooms that are no longer in the drawing are listed (and their shapes go); new rooms are open for matching.

## Slice 6b: rooms picked inside

- **Why:** a real client plan (the first floor sheet, tested 2026-12-18) draws its rooms as 38 920 open lines against 7 535 closed ones, with 274 room names as text and only 25 closed outlines of room size, so most rooms have no outline to take.
- **What:** in the mapping screen, "Pick rooms by clicking inside them" shows the drawing; a click finds the room from the wall lines around it (`features/cad/drawing/faces.ts`: the lines of the chosen layers are drawn on a grid around the click, the grid is flood-filled, the edge of the fill is the room; an opening up to the chosen width is closed by thickening the lines by half of it and growing the room back).
  The outline is shown, named from the tallest text inside, and added.
- **Kept as:** `plan_regions` (placement, key, outline in drawing units, name), a hash key so picking the same room again finds the same region.
  They are listed first in the mapping like any region, can be removed (with their mapping and shape), and are written as shapes the same way.
- **Measured on the real sheet** (156 room names, 25 m window, 5 cm cells): walls and openings only found a closed room for 43 of 80 clicks at 0.6 m (29 of them the whole flat); adding the layers of fixtures and furniture as barriers gave 62 of 80 room-sized, 1 flat, 17 not closed.
  The layers and the opening width are therefore the person's to set per drawing, with a warning when a result is large.
- **Also:** the converter no longer gives a room name to an outline smaller than 25 text heights square (furniture took the names), and is version 2.
