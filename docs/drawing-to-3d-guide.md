# Creating the 3D model from drawings

Status: 21 December 2026. A first version. The design and the research behind it are in `docs/plans/drawing-driven-3d.md`.

The drawing is the source of the 3D model: nothing is traced by hand on the map, and no coordinates are typed.

## Before you start

- The project has its locations: the buildings (towers) and their levels (floors).
- You can edit locations and view design files (a project manager can).
- Local development: `docker compose up -d` is running, including the CAD converter that prepares drawings.

## 1. Upload the drawings

In **Design**, upload each floor plan as DWG or DXF (ground floor, typical floor, basement) and wait until each one can be viewed.

Linking a drawing to locations is optional. It only files the drawing under a building or floor, so it shows in that location's Drawings tab. It does not put anything in 3D.

## 2. Open the builder

Click **Build from drawings** in **Design**: above the file list, or under **Show in 3D view** on a drawing, which opens with that drawing chosen. The same button is in **3D view** (bottom right with nothing modelled, then an icon in the view tools).

## 3. Box each building

1. Choose the sheet that shows **every** building, usually the ground floor, and check its unit (often millimetres).
2. Where the drawing writes a building's name once, as it is in Locations (for example "BLOCK A"), its box is already proposed. Check each one. For any building without a box, or with a wrong one, click **Box it** (or **Box again**), scroll to zoom in, and click two opposite corners around **only that building**. A yellow note appears on a box that holds another building's name or covers much the same ground as another box.
3. Check the area shown under each name. It should be about the size of one building's floor (a few hundred m² on the Mantri Flora set).

A site plan draws every building's floor side by side. Each building takes only its own part. Do not select the whole sheet for each building: that puts them all in the same place, each the size of the site.

**Flatten to a rectangle** throws the traced outline away and keeps a plain rectangle; you do not need it to accept a box. Use it only when the traced outline is wrong. **Leave out** drops a building from this build.

## 4. Add the other sheets

Click **Next: the other sheets**. Each other drawing is lined up automatically, by the labels it shares with the first one. Tick the floors each drawing shows. The ticks are proposed from the file name, so check them.

| Mantri Flora drawing | Floors |
|---|---|
| Ground floor plan | Ground floor |
| Typical floor plan 2,4,5,8,9 & 10 | Floors 2, 4, 5, 8, 9, 10 |
| Basement floor plan | Basement |

A sheet that cannot be lined up is left out. Place it by hand from its page in Design (**Place on floors**).

## 5. Place the site on the map

1. Click where the middle of the site is.
2. Turn the site until it matches the ground (0 means the top of the sheet is north).
3. Set the floor heights and check which level is at ground for each building.
4. Click **Build the model**.

Building again replaces the outlines. Progress is kept.

## 6. Look at the result

- Each building stands in its own place with its floors stacked.
- Show one floor on its own (double click it) to see its plan and low walls.
- Progress colours the floors.

## 7. Rooms (optional)

In **Design**, open a floor plan, click **Map regions**, open **Find rooms from their names on the plan**, untick the wrong ones and click **Create**. Each room becomes a location under the chosen floor and can take its own progress. Check the list first: some sizes can be wrong.

## What was developed

| Part | What it does | Where |
|---|---|---|
| Level tick boxes | A drawing goes on any set of floors, not only one From and To range | `apps/web/src/features/design/PlaceOnLevelsModal.tsx` |
| Missing buildings notice | Says which linked buildings are not in the 3D view | `apps/web/src/features/design/PlacementCard.tsx` |
| Build from a drawing | The three steps: box, other sheets, map | `apps/web/src/features/space/setup/FromDrawingModal.tsx`, `SheetRow.tsx`, `SiteMap.tsx` |
| Outline tracing | Traces a building's outline from wall and column lines inside its box | `apps/web/src/features/space/setup/from-drawing.ts` |
| Sheet alignment | Finds the shift between two sheets from the labels they share | `apps/web/src/features/space/setup/align.ts` |
| Floor proposals | Reads floor numbers and names from a file name | `apps/web/src/features/space/setup/sheet-levels.ts` |
| Server build | Writes outlines, stacks floors and places every sheet in one transaction | `apps/api/src/space/plans/from-drawing.service.ts`, `PUT /api/v1/projects/:id/space/plans/from-drawing` |
| Shared contract | Request and response schemas | `packages/shared/src/space-from-drawing.ts` |
| Walls in 3D | Raises wall lines on a floor shown on its own | `apps/web/src/features/cad/plan/CadWallLayer.tsx`, `wall-geometry.ts` |
| Room finding | Finds closed rooms around room names | `apps/web/src/features/cad/drawing/rooms.ts`, `apps/web/src/features/design/FindRoomsPanel.tsx` |

## Known limits

- Nothing stops boxes that overlap or are far too big.
- Traced outlines can be jagged, and linked buildings can run into each other.
- Walls are lines raised to waist height: there are no doors, windows or real heights in a flat drawing.
- A sheet that shows only one building, repeated for several, is not handled by this flow.
- Not done yet: glossary terms in `docs/domain-model.md`, ADR 0040, and browser tests for alignment, walls and rooms.
