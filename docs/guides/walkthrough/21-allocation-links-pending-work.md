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

1. Open "Schedule" and note the banner line "123 activities name work that has no allocation yet".
2. Open "BOQ" and find item 1.1.1.1.
   Its "Assigned to locations" cell reads "Add a quantity first".
3. Click "Add a quantity first": the "Quantity" cell opens for editing.
   Type a quantity and press Enter.
4. Click the item's "Assigned to locations" cell (now 0%) to open the drawer.
5. Keep "Spread over many", choose the project under "Under" and "Tower" under "Spread over every", and click "Spread ...".
6. Go back to "Schedule".

## What you should see

- The toast "Spread over 5 towers", and the drawer says "Fully assigned".
- The cell reads 100%.
- On Schedule the banner reads "118 activities name work that has no allocation yet": 5 activities linked themselves.
- "Allocate the work" lists the activities still waiting; the 5 that linked are no longer in it.

## Checks

- Open one of the 5 activities (click its name): its BOQ item is linked to the new allocation at its tower, with the default weight.
- Try the same with "Floor" under "Spread over every" on another item with a quantity: the work spreads, but no activity links.
- An item with no quantity offers no drawer, only "Add a quantity first" (hover it for the reason).

## Why

- An allocation places part of an item's quantity, so it needs a quantity first; activities keep the work they name until it exists (ADR 0026, "Pending linked work"; [domain model 20.5](../../domain-model.md#205-project-import-and-data-gaps)).
- Spreading over every Floor links nothing here: in `project.mpp` the towers and floors sit side by side under the building, not floors inside towers, and the activities name a Tower.
- The schedule can come before the BOQ: activities link as soon as the work exists ([demo script](../../demo-script.md) section 2a, "Allocation and pending linked work").

## Known gaps

- Shortcut 97: which links an allocation made automatically is known only from the audit log, and an activity whose links were all removed by hand links itself again to the next matching allocation ([shortcuts](../../shortcuts.md)).
- Shortcut 93: a range task links to the lower floor only, and a BOQ item with no tower in its branch sits at the project root ([shortcuts](../../shortcuts.md)).
- Shortcut 100: the "Floors by tower" card still shows "Add floors under a tower" for this project ([shortcuts](../../shortcuts.md)).
