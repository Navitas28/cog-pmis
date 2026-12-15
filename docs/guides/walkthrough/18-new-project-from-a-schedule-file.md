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
3. Choose `docs/samples/project.mpp` under "Schedule file" (it is a real customer file, gitignored: ask the team for it).
4. Fill "Project name" and "Project code", leave the customer at "Select" ([step 19](19-project-setup-and-data-gaps.md) sets it, to show a gap closing), leave the dates empty, and click "Upload and check".
5. Wait on "Reading project.mpp" while the schedule converter reads the file.
6. On "Outline roles", read the four tiles and the "Outline levels" table, then open a few branches under "Outline".
7. Click "Preview" and read "Locations to create", "Issues found", "Draft BOQ items" and "What the import assumes".
8. Click "Create project".

## What you should see

- The steps "File", "Outline roles", "Preview" and "Create project" across the top.
- The tiles: "Locations" 22 ("2 added to complete the tree"), "Draft BOQ items" 59, "Activities" 166 with "126 links, ..." under it, and "Issues to check".
- 21 issues in all: 14 "Ranges", 3 "Repeated names", 2 "Possible typos", 1 "Several locations in one name" and 1 "Names taken as one".
  The tile counts typos and repeated names as warnings ("5 warnings") and the rest as notes ("16 notes to read").
- "Outline levels", each choice marked "(suggested)": level 1 "Activity only", level 2 "BOQ group", level 3 "BOQ item", level 4 "Location", level 5 "Sub-item".
- Under level 4: "22 of 92 name no known location, so they are taken as lines of the item above them."
- In "Locations to create", the site and the building carry the "Added" badge.
- "Create project" shows "Creating the project" with one row per step, then lands on the project home with the message "Project created from project.mpp. The setup list on its home shows what to fill in next."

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
- `.mpp`, `.mpx` and Primavera files are read by the schedule converter (ADR 0025); MS Project XML is read without it.
- The full flow is in `docs/demo-script.md` section 2a ([demo script](../../demo-script.md)).

## Known gaps

- Shortcut 92: one role per level with branch overrides, location words only in English from the vertical pack, and no per-line typo choice in the preview ([shortcuts](../../shortcuts.md)).
- Shortcut 93: a task named for a floor range links to the lower floor only ([shortcuts](../../shortcuts.md)).
- Shortcut 86: durations are read in calendar days, and an MS Project file with custom WBS codes that are not dotted imports flat ([shortcuts](../../shortcuts.md)).
- Shortcut 95: one project per import from a multi-project file ([shortcuts](../../shortcuts.md)).
- Shortcut 98: the import's child batches show in the project's import log as ordinary batches ([shortcuts](../../shortcuts.md)).
