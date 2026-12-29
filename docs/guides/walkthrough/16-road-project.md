---
id: "16"
title: Road project - chainage, layers, sides and the map
track: walkthrough
routes:
  - /projects/$projectId
  - /projects/$projectId/locations
---

## Goal

Prove that a road project is set up along its chainage, takes progress per layer and side over a chainage range without counting a stretch twice, and shows that progress on the map along the alignment.

## Role

The project manager from [step 00](00-tester-setup.md), signed in with phone and one-time code.
The person who creates a project is added to it; other people get access under Company settings > "Users", in the "Projects" column.
Files: `sample-road-boq.xlsx` (the BOQ) and `road-centreline.kml` (the alignment), from "Sample files" on this guide.

## Actions

1. On the Portfolio click "New project", choose "Road", keep "Start empty", fill "Project name", "Project code" and the customer, enter "Length (km)" 10 and click "Create project".
2. Open "Locations".
3. Hover the row "Package 1", click the scissors ("Split by length"), enter 2.5 in "Length of each stretch (km)" and click "Split".
4. Hover "Package 1" again, click "Add inside", choose "Type" "Structure", name it "Box culvert", enter "At chainage" 3+850 and click "Add".
5. Open "BOQ", click "Import Excel" and import `sample-road-boq.xlsx` as in [step 05](05-boq-import.md).
6. In row B2 "Wet mix macadam" click the "Assigned to locations" cell; in the drawer choose "Spread over many", "Under" "Package 1", "Spread over every" "Stretch", "Layer" "WMM", then click "Spread 45,000 Cum".
7. Open "Progress" and click "Record progress update"; the drawer opens on "Chainage range".
   "Location" is already set to the only package; with work in several packages it starts empty and must be chosen.
   Choose "Work" "WMM: B2 Wet mix macadam" and record these one after another, each with "Save":
   1. "From chainage" 0+000, "To chainage" 1+000, "Side" "LHS", "Change" "Done".
   2. The same range with "Side" "RHS".
   3. The same range with "Side" "Both sides" again.
   4. 0+500 to 1+000, "Both sides", "Change" "Remove (correction)", with "Reason for the correction" "Failed density test".
   5. 2+000 to 3+000, "Both sides", "Done".
8. Open the project "Overview"; in the "Map" card click "Import alignment", choose `road-centreline.kml`, check that "Line" reads "Centreline km 0-10" (the file also holds a short access track) and click "Save alignment".
9. On the map, hover the road, open "Layers" at the top right, and click a coloured stretch.

## What you should see

- After action 1 the toast "Project created. Next, set up its locations."; the project subtitle reads "<code> · Road · Employer: <name>", because a road calls the customer the employer.
- After action 2 the tiles "Packages" 1, "Stretches", "Segments" and "Structures" 0, the "Chainage map" card and "Package 1" from 0+000 to 10+000.
- After action 3 the toast "Split done" and four stretches named "0+000 to 2+500" to "7+500 to 10+000", coded P1-ST1 to P1-ST4, drawn to scale in the "Chainage map".
- After action 4 the culvert shows as "at 3+850" and as a diamond on the "Structures" line of the chainage map.
  "Package 1" keeps its scissors.
- After action 6 the toast "Spread over 4 stretches": 11,250 Cum of WMM on each stretch, split by chainage length.
- In action 7, entries 1 and 2 add 2,250 Cum each to P1-ST1, entry 3 is refused with "This range is already reported as done", entry 4 takes 2,250 Cum off again, and entry 5 saves "2 entries" (P1-ST1 and P1-ST2, 2,250 Cum each).
- The "Latest updates" list keeps every entry; the removal carries the badge "Range correction" and its reason.
- After action 8 the toast "Alignment saved: <length>", and the "Map" card shows the road with km posts and the layer switch "WMM 15%".
- Done stretches are drawn per side ("Done (left and right side drawn apart)"); hovering the road shows the chainage; a click shows the item, the stretch, the layer, the range and "Done <n>%".

## Checks

- In "BOQ", item B2 reads "Done" 15% (6,750 of 45,000 Cum): one side counts half the stretch, and the repeated range added nothing.
- P1-ST1 is 40% done (0+000 to 0+500 both sides, 2+000 to 2+500 both sides) and P1-ST2 20%.
- A stretch cannot be added outside its parent's range: "Chainage range must lie inside the parent's range".
- The scissors on "Package 1" a second time open "Split Package 1" with the note "Package 1 already has stretches over its chainage. Delete them first to split it again." and "Split" disabled; the culvert at a point does not count.
- "Add package" asks for "From chainage" and "To chainage" ("Optional"), not "At chainage"; a package added with 10+000 to 15+000 shows "10+000 to 15+000", gets its own bar on the "Packages" line of the chainage map and the scissors.
  The same start and end is refused with "End chainage must be greater than start chainage"; a structure added inside a package asks for "At chainage" instead.
- A second package over chainage already in use, added with "Add package" as "Bypass" from 2+000 to 5+000, does not cover "Package 1" on the chainage map: every package is then drawn on its own lines, one below the other on the same scale, each headed by its name and range ("Bypass 2+000 to 5+000").
- Packages, stretches and structures on the chainage have no "Duplicate" button: a copy would lie over the same chainage.
- A removal without a reason is refused, and removing a range that is not done is refused with "Nothing is reported as done over this range".
- A range over chainage with no WMM assigned is refused with "Nothing of this item is assigned over that chainage range".
- Two packages can both start at 0+000: a range is recorded only at the "Location" chosen, never at both.
- A range that goes past the chosen "Location" is refused with "The range goes past <location>", so no part of it is left out unseen.
- The alignment is refused when its length is far from the project's chainage length; "Difference" turns red and "Save alignment" stays disabled.
- Labels follow the road pack: "Package", "Stretch", "Segment", "Structure", "Chainage", the layers "Subgrade", "GSB", "WMM", "DBM", "BC", the sides "Both sides", "LHS" and "RHS", and "Employer" for the customer.
- A site engineer given access to the project can record progress over a range but cannot split, add or import.

## Why

A road is tracked along its chainage, not as a tree of floors; packages, stretches and segments carry a from and to chainage, and layers are an attribute of the work, not extra locations ([domain model 8.2](../../domain-model.md#82-linear-assets), [domain model 9](../../domain-model.md#9-vertical-packs)).
Progress over a range is merged per side, so a stretch reported twice counts once, and a correction is a new entry that takes a stretch out again; nothing is overwritten ([ADR 0018](../../adr/0018-range-corrections.md)).
One side done is half of a stretch laid on both sides.
A range that crosses stretches is split over them, which is why one update can save two entries.
The map draws the done ranges along the imported centreline, and the chainage is measured along it in proportion ([ADR 0009](../../adr/0009-maps.md), [domain model 18.1](../../domain-model.md#181-map)).
The seeded road demo follows the same flow in `docs/demo-script.md`, section 6; the 3D view of a road is in the 3D space track ([step 35](35-road-setup-and-scene.md)).

## Known gaps

- Shortcut 85: an allocation import from Excel sets plain quantities only, with no layer, chainage or side; use "Spread over many" or "One location" for road work ([shortcuts](../../shortcuts.md)).
- Shortcut 89: road items have no categories, so "By location" progress offers only the stages "Started" and "Completed" ([shortcuts](../../shortcuts.md)).
- Shortcut 52: measured chainage ranges from the measurement book are not drawn on the map ([shortcuts](../../shortcuts.md)).
- Shortcut 23: without a MapTiler key, satellite imagery falls back to Esri World Imagery ([shortcuts](../../shortcuts.md)).
