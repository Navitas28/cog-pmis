---
id: "24"
title: Clear the gaps, then revert
track: project-import
routes:
  - /projects/$projectId/imports
---

## Goal

Fixing every blocking gap unblocks running bills, and a whole-project import can be reverted only while nothing it created was changed.

## Role

The project manager.

## Actions

1. Open the small project made from `tower-block-schedule.xml` in [step 23](23-schedule-converter-down.md).
2. On its home, use the "Project setup" card's fix links: "Add rates", "Add quantities" and "Add units" open the BOQ filtered to the items missing each; fill the "Rate", "Quantity" and "Unit" cells.
3. Click "Set the customer" and set one, as in [step 19](19-project-setup-and-data-gaps.md).
4. Open "Running bills".
5. Open "New project" and, under "Projects from schedule files", click "Revert" on the small project's import, then "Revert import".
6. Upload `tower-block-schedule.xml` (from "Sample files" on this guide) once more as a third project with a new code, and click "Create project".
7. On its home, copy the address from the browser.
8. Without changing anything in it, go back to "New project", click "Revert" on its import, then "Revert import".
9. Open the copied address.
10. Try "New project" > "Start empty" with the reverted project's code.

## What you should see

- Each fixed gap leaves the card; once the last blocking one is fixed, the banner on "Running bills" is gone and "New bill" is enabled.
- The card stays while warnings remain, reading "Nothing blocks work. The warnings below make figures more complete."
- Reverting the edited small project is refused, in the dialog, with "This import cannot be reverted: ..." and the reason.
- Reverting the untouched import: "Import of tower-block-schedule.xml reverted. The project ... is archived.", and the import's status reads "Reverted".
- The archived project is gone from the Portfolio, its lists, counts and map.
- The copied address opens "This project is archived", the subtitle "... · Archived" and "Back to the portfolio"; nothing in it can change.
- Creating a project with the same code is refused: 'Project code "..." is kept by an archived project'.

## Checks

- The revert dialog says what a revert does before you confirm: the project is archived, and the locations, BOQ items, activities and baseline 1 it created are removed.
- The import logs: "BOQ" > "Excel" > "Import log", and "Project settings" > "Imports" card > "Import log" (both open the same project import log); each step of a project import (locations, BOQ items, activities) is an ordinary batch there.

## Why

- A revert must never remove data someone has worked on, so any change to a record the import created, or anything added to the project, refuses it (ADR 0026, "Revert"; [domain model 20.2](../../domain-model.md#202-excel-import) and [20.5](../../domain-model.md#205-project-import-and-data-gaps)).
- The project is archived, not deleted, so links to it still explain what happened, and its code stays reserved.
- Only blocking gaps stop actions; warnings make figures more complete and block nothing.

## Known gaps

- Shortcut 98: the archived project keeps its code, the customer and company calendar the import added stay behind, and the import's batches are not nested under it in the log ([shortcuts](../../shortcuts.md)).
- Shortcut 99: a reverted project keeps its schedule calendar override, so the company settings check can name the hidden archived project ([shortcuts](../../shortcuts.md)).
- Shortcut 97: a revert finds the links an allocation import made only from audit entries ([shortcuts](../../shortcuts.md)).
- Shortcuts 83, 86 and 90 to 100 cover the project import track as a whole; backlog Phase G holds the plan to pay them back ([backlog](../../backlog-shortcuts.md)).
