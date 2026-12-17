---
id: "18"
title: New project from a schedule file
track: project-import
routes:
  - /projects/new
  - /project-imports/$importId
---

## Goal

A project is created from an MS Project file, after the tester has checked what each outline level becomes and what the import found.

## Role

The project manager from [step 17](17-fresh-company-and-project-manager.md), signed in with their phone number.

## Actions

1. On the Portfolio, click "New project" and pick "Building" under "1. Project type".
2. Under "2. Details", choose "Create from a schedule file".
3. Choose `tamarind-grove-programme.xml` (from "Sample files" on this guide) under "Schedule file".
   It is the MS Project programme of an invented project, "Tamarind Grove": two towers of a ground and three floors.
4. Fill "Project name" (for example "Tamarind Grove") and "Project code", leave the customer at "Select" ([step 19](19-project-setup-and-data-gaps.md) sets it, to show a gap closing), leave the dates empty, and click "Upload and check".
5. On "Outline roles", read the four tiles and the "Outline levels" table, then open a few branches under "Outline".
6. Click "Preview" and read "Locations to create", "Issues found", "Draft BOQ items" and "What the import assumes".
7. Click "Create project".

## What you should see

- The steps "File", "Outline roles", "Preview" and "Create project" across the top.
- The tiles: "Locations" 12 ("2 added to complete the tree"), "Draft BOQ items" 13, "Activities" 65 with "40 links, 42 to link to work" under it, and "Issues to check" with "1 warning" and "1 note to read".
- 2 issues in all: 1 "Possible typos" ("Secnd floor" may be a misspelling of "Second floor"; it was placed at Second floor) and 1 "Ranges" ("Ground floor to Third floor" is placed at the lowest, Ground floor).
  The tile counts the typo as a warning and the range as a note.
- "Outline levels", each choice marked "(suggested)": level 1 "BOQ group" (EARTHWORK, CONCRETE ...), level 2 "BOQ item", level 3 "Location" (Tower A, Tower B) and level 4 "Location" (the floors).
- In "Locations to create", the site and the building carry the "Added" badge, with Tower A and Tower B under the building, each with Ground floor to Third floor.
- "Draft BOQ items" reads "4 BOQ groups and 9 BOQ items, with codes from the outline", from 1 EARTHWORK to 4.2 External painting.
- "Create project" shows "Creating the project" with one row per step, then lands on the project home with the message "Project created from tamarind-grove-programme.xml. The setup list on its home shows what to fill in next."

## Checks

- Nothing is created before "Create project": until then the project is not on the Portfolio.
- Change one level under "Stands for": the tiles show "Updating preview" and change; set it back to the "(suggested)" choice.
- The pencil on a line ("Change role: ...") offers "This line" and "Level N lines in this branch", each "As its level" by default: a change there affects that branch only.
- Back on the New project page, "Projects from schedule files" lists the import as "Created", with "Revert" ([step 24](24-clear-the-gaps-then-revert.md)).
- As the admin, "Company settings" > "Users" now shows "1" in the project manager's "Projects" cell.

## Why

- A schedule is a tree, and a line's level is its indent depth; "Stands for" tells the import what each level makes (ADR 0026, "Outline roles").
- Every line is still imported as an activity, whatever its level stands for, so the schedule matches the file.
- "(suggested)" is a guess from the outline and the building words of the vertical pack; the person confirms it.
- Issues are shown, never fixed silently: fix the file and upload it again, or carry on and fix it in the product.
- MS Project XML, the format of this file, is read inside the API; `.mpp`, `.mpx` and Primavera files are read by the schedule converter (ADR 0025), which [step 22](22-schedule-reimport-and-other-formats.md) uses.
- The full flow is in `docs/demo-script.md` section 2a ([demo script](../../demo-script.md)).

## Known gaps

- Shortcut 92: one role per level with branch overrides, location words only in English from the vertical pack, and no per-line typo choice in the preview ([shortcuts](../../shortcuts.md)).
- Shortcut 93: a task named for a floor range links to the lower floor only ([shortcuts](../../shortcuts.md)).
- Shortcut 86: durations are read in calendar days, and an MS Project file with custom WBS codes that are not dotted imports flat ([shortcuts](../../shortcuts.md)).
- Shortcut 95: one project per import from a multi-project file ([shortcuts](../../shortcuts.md)).
- Shortcut 98: the import's child batches show in the project's import log as ordinary batches ([shortcuts](../../shortcuts.md)).
