# Plan: the 3D view is built from the drawings

Status: 22 December 2026.
A first version of phases 0 to 4 is built (ADR 0042), with box proposals and raised walls.
Still open: outline quality on linked buildings, wall visibility, browser tests for phases 2 to 4.
Also not built: the overlay to check a sheet's alignment and the two-point fallback (a doubtful position is accepted with a tick, and a sheet that fails is placed by hand from its own page), and per-sheet unit and rotation (shortcut 170).

## 1. The problem

A person draws each tower by hand on a map, then uploads drawings and places each one with typed coordinates.
The two never meet.

Measured on a test project built from real drawings:

| What | Value |
|---|---|
| Block A outline drawn on the map | 29,099 m² |
| Block A on the drawing (walls, about 23 x 33 m) | 468 m² |
| Result | The plan is a speck on a huge slab |
| Placements needed (5 blocks x 3 drawings) | 15, each with typed numbers |
| Typical floor plan (floors 2, 4, 5, 8, 9, 10) | Shown on floors 1 to 10, the form takes one range |
| "Linked locations" (5 towers, 50 floors) | Draws nothing in 3D |

The drawing already holds each block's position, size and shape, so asking a person to trace it is the wrong way round.

## 2. How other products do it

From web search summaries of vendor pages, not from hands-on use.

| Product | What it does | What we take |
|---|---|---|
| [Procore, Map 2D Sheets](https://v2.support.procore.com/product-manuals/model-manager-project/map-2d-sheets) | Two matching points align sheets to a model; several sheets are mapped in one batch, each batch with a level | Align once, apply to many sheets |
| [Procore, automated area takeoff](https://v2.support.procore.com/pl-pl/product-manuals/estimating-project/tutorials/run-automated-area-takeoffs/) | Detects closed areas on a floor plan; the scale is set by the person | Detect, then let the person confirm |
| [Asite, 2D floorplan agent](https://www.asite.com/cognitive-cde/room-detection-agent) | Outlines rooms on a PDF plan and builds the location tree from them | Create locations from the drawing, not before it |
| [OpenSpace](https://www.openspace.ai/products/clearsight/) | Progress by floor and room; a BIM model is optional | Progress tracking does not need BIM |
| [Buildots](https://buildots.com/product/) | Needs a BIM model | The other end: not our starting point |
| [ARCHLine.XP](https://help.archlinexp.com/hc/en-us/articles/21074468259089) | Turns a DWG plan into a building model, guided by the person | Walls from linework is possible, but assisted |

I found no product that turns a set of 2D DWG files into a stacked progress model with no input.
Plan for "the app proposes, the person confirms".

## 3. What the output should be

One flow, starting from the files.
No tracing on a map, no typed coordinates.

1. **Upload** the drawing set.
2. **Sheets:** for each file the app proposes the levels, read from the file name ("floor plan2,4,5,8,9 & 10").
   The person corrects with tick boxes.
3. **Blocks:** the app shows the ground floor sheet.
   The app proposes a box for each block from the names written on the sheet.
   The person checks or drags each box and picks or creates its tower.
   The app traces the outline.
4. **Line up:** the app lines the other sheets up with the first one by matching their texts.
   The person sees an overlay and accepts it, or clicks two points where matching failed.
5. **Site:** the person moves and turns the whole site once on the satellite map.
   All blocks move together.
6. **Heights:** floor heights, asked as today.
   The plans do not hold them.
7. **Build.**

What the 3D view then shows:

- Every block with its real outline, size and position relative to the others.
- Plans visible on the isolated or top floor without switching anything on.
- A floor with its own drawing uses that outline; basement and terrace can differ from the typical floor.
- Later: walls of the isolated floor raised from the wall layers, and rooms coloured by progress.
- A floor with no drawing is drawn plain and says so.

Drawing on the map stays for projects with no CAD files.

## 4. What the drawings can and cannot tell us

| Information | From the DWG? | Evidence |
|---|---|---|
| Block outline | Yes, with a box round each block, proposed or drawn | `silhouette()` in `features/cad/drawing/faces.ts`; it traced all five blocks of the test drawings |
| Blocks relative to each other | Yes | One sheet holds the whole site |
| Sheet to sheet alignment | Yes, on the three sheets tried | Matching texts gave one exact shift: 208 distinct texts on the typical sheet, 17 on the basement |
| Which levels a sheet shows | Only from the file name | Proposed, then confirmed |
| Unit | No, these files do not say | Proposed from room sizes, then confirmed |
| Position on earth, north | No | One placement of the site by the person |
| Floor heights | No (plan views only) | Asked |
| Rooms | Partly | ADR 0039: 62 of 80 clicks gave a room-sized outline; automatic outlines on the ground sheet are 453, mostly not rooms |

Limits to accept: a proposed block box needs checking, and is drawn by hand where no block name is on the sheet (linked wings merge neighbours), and a parking basement has no walls to trace, so it takes the block outline or the person's own.

## 5. Changes required

### Data

- A **drawing set** alignment per project: for each drawing version, its shift, rotation and unit relative to the first sheet.
  Placements are derived from it.
- A **site placement** per project: one point and a north angle on the map for the first sheet.
- Traced tower outlines are stored as `generated` shapes: an imported (`dxf`) shape must belong to one placement and is deleted with it, which would let "Remove plan" delete the tower.
  So they can also be adjusted on the map.
- `model_placements` is unique on file and tower, with any list of levels.
  The table already allows separate floors; only the form does not.
- New terms go into the domain model glossary first, and the decision into ADR 0042.

### API

- One "build from drawings" call that writes outlines, shapes, reference points and placements for all blocks in one transaction, with `tenant_id` on every query.
- A hand-drawn outline is replaced only after the screen says which towers it replaces.
  Progress is on the nodes, so it is not affected.

### Web

- A new setup path, "Start from drawings", beside the map questions.
- Block boxes on the drawing viewer, with the traced outline shown for confirmation.
- Sheet table with a tick box per level.
- Overlay check for alignment.
- Site placement: the traced outlines dragged and turned on the satellite map.
- 3D: plans visible by default on the isolated or top floor; a notice for "linked but not placed".

## 6. Phases

| Phase | What | Done when |
|---|---|---|
| 0. Stop the confusion | Tick boxes for levels in Place on levels; place on several towers where references exist; "not placed" notice; plans visible after placing | The typical plan sits on 2, 4, 5, 8, 9, 10 only |
| 1. Outlines from the drawing | Box per block, traced outline, site placement once | Sample set: five blocks, each within 10% of its traced area, in their true relative positions, no tracing on the map |
| 2. Sheets line themselves up | Text matching with overlay check; build all placements in one step | Five drawings placed on five blocks with no typed coordinates |
| 3. Walls | Raise wall-layer lines on the isolated floor | Floor 1 of Block A reads as a floor with walls, at an acceptable frame rate on a tablet |
| 4. Rooms | Propose rooms and create their locations from them | A floor's rooms are created and coloured by progress after one review |

Phases 0 to 2 answer the complaint.
Phases 3 and 4 make it look and track like the drawing.

## 7. Risks and open questions

- Tried on one client's drawings only.
  Text matching and wall layer names may differ elsewhere.
  A second project's files are needed before phase 2 is called done.
- Do clients send a site or ground floor sheet with all blocks?
  Without one, each block is positioned separately.
- Are PDF-only clients in scope?
  None of the automatic steps work on a scan.
