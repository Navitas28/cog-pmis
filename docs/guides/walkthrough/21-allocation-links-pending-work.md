---
id: "21"
title: Allocation links pending work
track: project-import
routes:
  - /projects/$projectId/boq
  - /projects/$projectId/schedule
---

## Goal

Assigning a BOQ item's quantity to locations links the activities that were waiting for that work, without touching the schedule.

## Role

The project manager.

## Actions

1. Open "Schedule" and note the banner line "42 activities name work that has no allocation yet" and the "Activities" tile, "0 linked to BOQ work".
2. Open "BOQ" and find item 1.1 "Excavation for foundations".
   It has the contract's quantity from [step 20](20-boq-import-with-pairing.md), and its "Assigned to locations" cell reads 0%.
3. Click the cell to open the drawer: it reads "0 of 2,850 m3" and "Nothing assigned yet.".
4. Keep "Spread over many", choose the project under "Under" and "Tower" under "Spread over every", and click "Spread 2,850 m3".
5. Close the drawer and go back to "Schedule".

## What you should see

- The toast "Spread over 2 towers", and the drawer says "Fully assigned".
- The cell reads 100%.
- On Schedule the banner reads "40 activities name work that has no allocation yet", and the tile "2 linked to BOQ work": the excavation of Tower A and of Tower B linked themselves.
- "Allocate the work" lists the activities still waiting; the 2 that linked are no longer in it.

## Checks

- Open one of the 2 activities (click its name): its BOQ item is linked to the new allocation at its tower, with the default weight.
- Do the same with item 2.3 "RCC M25 columns", spreading over every "Floor": the toast reads "Spread over 8 floors", and the banner drops to 32, with "10 linked to BOQ work".
- Nothing in the schedule changed: the activities keep their dates and names, only the links were added.

## Why

- An allocation places part of an item's quantity, so it needs a quantity first; activities keep the work they name until it exists (ADR 0026, "Pending linked work"; [domain model 20.5](../../domain-model.md#205-project-import-and-data-gaps)).
- Each activity names a tower, or a floor inside a tower, so spreading over towers links the work planned tower by tower, and spreading over floors the work planned floor by floor.
- The schedule can come before the BOQ: activities link as soon as the work exists ([demo script](../../demo-script.md) section 2a, "Allocation and pending linked work").

## Known gaps

- Shortcut 97: which links an allocation made automatically is known only from the audit log, and an activity whose links were all removed by hand links itself again to the next matching allocation ([shortcuts](../../shortcuts.md)).
- Shortcut 93: a range task links to the lower floor only, and a BOQ item with no tower in its branch sits at the project root ([shortcuts](../../shortcuts.md)).
