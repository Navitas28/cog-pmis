---
id: "04"
title: Location tree and Duplicate floors
track: walkthrough
routes:
  - /projects/$projectId/locations
---

## Goal

The project has its location tree, site > building > tower > floors, with typical floors made in one go by "Duplicate".

## Role

The admin or the project manager of the project.
The site engineer can only look.

## Actions

1. Open the project and click "Locations" in the project menu.
   The screen says "No locations yet" and "Start with a site, then add what sits inside it."
2. Click "Add site", type a name in "Name" (for example "Main site") and click "Add".
3. Hover the site's row and click the "Add inside" button (the plus) at its right.
   Type a name for the building (for example "Block A") and click "Add".
4. Hover the building's row and click "Add inside".
   Under "Type", choose "Tower", name it "Tower 1" and click "Add".
5. Hover the tower's row and click "Add inside"; name the floor "Floor 1" and click "Add".
6. Hover "Floor 1" and click the "Duplicate" button (two sheets).
   The dialog "Duplicate Floor 1" asks for "Number of copies"; type 4 and click "Create copies".

## What you should see

- After each "Add", a message such as "Site added", "Building added", "Tower added" or "Floor added".
- After "Create copies", the message "4 copies created" and "Floor 2" to "Floor 5" under "Tower 1", each with its own code.
- The tiles "Sites" 1, "Buildings" 1, "Towers" 1 and "Floors" 5.
- The "Location tree" card, its subtitle "Hover a row for actions", and on each row the buttons "Add inside", "Duplicate", "Rename" and "Delete" when hovered.
- An amber note at the top: "5 locations have no allocations", with the link "Allocate BOQ items".
  It clears in [step 06](06-assign-quantities.md).

## Checks

- "Add inside" on the site offers only a building (no "Type" list); on the building, "Type" offers "Tower" and "Floor"; on the tower, only a floor; on a floor, "Unit" and "Zone".
- "Duplicate" on "Floor 5" with 2 copies makes "Floor 6" and "Floor 7": names continue from the highest number among the siblings.
- "Duplicate" on a floor that has units inside copies the units too ("Copies Floor 1 with everything inside it. Names continue the numbering.").
- "Delete" on a floor with nothing assigned to it removes it after "Delete Floor 7?".
  After step 06, deleting a floor or anything above it is refused: "This location or one below it has BOQ quantities assigned. Remove those first."
- "Rename" changes the name only; the code stays.
- The "Allocate BOQ items" link opens the list filtered to the floors without allocations.
- Sign in as the site engineer: the tree shows, but there is no "Add site" button and no row actions.

## Why

- The location tree is generic; the location types and what may sit inside what come from the building vertical pack ([domain model](../../domain-model.md), sections 8.1 and 9).
  A floor may also sit directly under a building, for a building without towers.
- "Duplicate" exists for typical floors: a tower with twenty identical floors is one floor and one duplicate, not twenty dialogs.
  It copies locations only, never BOQ quantities placed on them.
- Codes are made for you and stay fixed when a location is renamed, so imports and exports keep matching ([domain model](../../domain-model.md), section 20.2).
- "Locations have no allocations" is a warning, not a block: such locations have no planned work, so their progress and value stay empty until BOQ quantities are placed there ([ADR 0026](../../adr/0026-project-import-and-data-gaps.md)).
- A location with work placed on it cannot be deleted, because progress and money hang on that placement.

## Known gaps

- Shortcut 69: a role cannot be limited to part of the location tree, such as one tower ([shortcuts](../../shortcuts.md)).
- Shortcut 87: there is no grid editor for locations; bulk changes go through "Import Excel" and the export ([shortcuts](../../shortcuts.md)).
- Shortcut 90: the "no allocations" warning never creates a task or a reminder ([shortcuts](../../shortcuts.md)).
