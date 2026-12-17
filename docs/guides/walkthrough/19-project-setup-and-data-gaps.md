---
id: "19"
title: Project setup card and data gaps
track: project-import
routes:
  - /projects/$projectId
  - /projects/$projectId/bills
---

## Goal

The project created in [step 18](18-new-project-from-a-schedule-file.md) says what is missing, blocks only the actions that missing data would harm, and links to where each gap is fixed.

## Role

The project manager; the admin for the Portfolio check.

## Actions

1. On the project home, read the "Project setup" card.
2. Click the red "Setup incomplete" pill beside the project name.
3. Open "BOQ", "Running bills", "Cash forecast", "Schedule" and "Progress" from the project menu, and read the banner on top of each.
4. On "Running bills", hover the disabled "New bill"; on "BOQ", hover the disabled "Submit for approval".
5. On the "Project setup" card, click "Add rates", then "Remove filter"; go back and click "Allocate the work", then "Allocate BOQ items".
6. Click "Set the customer": on "Project settings", the "Customer" card reads "Not set".
   Pick "+ Add new customer", type a name and click "Save".
7. Open the Portfolio, as the project manager and then as the admin.

## What you should see

- The card's counts: "4 to fix before BOQ approval, running bills, progress updates and a new baseline", "2 warnings" and "2 checks passed", over a bar reading "2 of 8 checks passed".
- Blocking items: "9 BOQ items have no rate", "9 BOQ items have no quantity", "9 BOQ items have no unit" and "1 contract has no customer", each with the actions it blocks ("Blocks: ...").
- Warnings: "42 activities name work that has no allocation yet" and "8 locations have no allocations".
- Under "Passed": "The project has a baseline" and "The working calendar has holidays".
- The pill scrolls to the card.
- "Add rates" opens the BOQ filtered to the 9 items with no rate, each under its parents, with "9 BOQ items have no rate" above the grid (`?missing=rate`).
- "Allocate the work" opens the Schedule filtered to the waiting activities (`?linked=pending`); "Allocate BOQ items" opens Locations filtered to the 8 floors (`?allocations=none`).
- After saving the customer: "... is now the customer", and the customer line is gone from the card and the banners, leaving 3 blocking items, and the bar reads "3 of 8 checks passed".
- On the Portfolio, the project carries a "Setup incomplete" badge, and "Needs attention" lists "Setup incomplete: N to fix", for both roles.

## Checks

- Hovering "New bill" reads "To create a running bill, first fix these: ...".
- On BOQ, the "BOQ value" tile is marked "partial" while items have no rate or quantity.
- The "Projected finish" tile reads "Not started" beneath its date: the file's programme started before today, so it is projected from today.
- The warnings block nothing: they stay on the card until done.

## Why

- Why 9 and not 13 items: only leaf items need rate, quantity and unit, while the 4 groups roll up.
- Why 8 and not 12 locations: only the floors, the lowest locations where work is placed, are counted; the site, the building and the towers above them are shown for context.
- Why 42 and not 65 activities: the 23 summaries never link to work, so the banner count differs from the "Activities" tile of step 18.
- Why the projected finish is later than the file's: a schedule that started before today is projected from today until progress is recorded (ADR 0014).
- Why a row looks blank under "Rate": that is the empty Rate cell; the "₹0" beside it is the calculated "Amount".
- An incomplete project is still usable: only BOQ approval, bills, progress on an item with no unit or quantity, and a new baseline wait, and the server refuses them too (ADR 0026, "Data gaps"; [domain model 20.5](../../domain-model.md#205-project-import-and-data-gaps)).

## Known gaps

- Shortcut 90: an open gap never creates a task or a reminder, however long it stays open ([shortcuts](../../shortcuts.md)).
- Shortcut 83: milestones on the home are inferred, as the import keeps no milestone flag ([shortcuts](../../shortcuts.md)).
