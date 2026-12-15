---
id: "06"
title: Assign quantities to locations
track: walkthrough
routes:
  - /projects/$projectId/boq
---

## Goal

Every BOQ item's quantity is placed at the locations where the work happens, while the BOQ is still a draft.

## Role

The admin or the project manager of the project.
The site engineer can see the assignments but not change them: assigning needs create on the BOQ, and removing needs delete.

## Actions

1. Open "BOQ".
   In the "Assigned to locations" column, click the bar and "0%" of item 2.2 (RCC M25).
2. The drawer opens with the item's code and name and "Assign the quantity to locations".
   Under "Locations", read the box: "Assigned 0 of 1,240 Cum" and "1,240 Cum still to assign".
3. Leave "Spread over many" chosen.
   Under "Under", choose "Tower 1"; under "Spread over every", choose "Floor".
4. Click "Spread 1,240 Cum".
5. Close the drawer and do the same for items 2.3, 3.1, 3.2, 4.1, 4.2 and 4.3.
6. For item 1.1.a, open the drawer, click "One location", choose the building under "Location", keep the full amount under "Quantity" and click "Assign".
   Do the same for 1.1.b, 1.1.c, 1.2 and 2.1, which are below-ground work.

## What you should see

- After "Spread", the message "Spread over 5 floors", the box at "Fully assigned", and under "Current assignments" "Floor 1" to "Floor 5" with 248 Cum each.
- After "Assign", the message "Assigned" and the building under "Current assignments".
- On the BOQ, each assigned item's bar full at "100%", and every item still "Draft".
- When all twelve items are placed, the tiles read "Assigned to locations" 100% and "Items still to assign" 0.
- The note "5 locations have no allocations" is gone from "BOQ" and "Locations".

## Checks

- Group rows (1, 1.1, 2) show nothing in "Assigned to locations": only items without sub-items are placed.
- An item with no quantity shows "Add a quantity first" instead of a bar; clicking it opens the quantity cell.
- Lowering 2.2's quantity below what is assigned is refused: "Quantity cannot be less than the 1240 already assigned to locations".
- Under "One location", a quantity above what is left is refused: "Only" the amount "is left to assign for this item".
- The bin beside an assignment removes it and the item shows its quantity as still to assign again.
  Once progress is recorded there ([step 08](08-progress.md)) the bin is greyed out with "Progress reported, cannot remove".
- Deleting a floor that now holds quantities is refused on "Locations": "This location or one below it has BOQ quantities assigned. Remove those first."
- "Revert" of the BOQ import ([step 05](05-boq-import.md)) is now refused with the reason, because the items are in use.
- Sign in as the site engineer and click an item's bar in "Assigned to locations": the drawer reads "Where the quantity is assigned", with the "Assigned" box and "Current assignments" but no "Spread over many", "One location", "Spread", "Assign" or bin.
  Hovering the bar says "See where it is assigned" instead of "Assign to locations".
- After the BOQ is approved ([step 10](10-people-and-boq-approval.md)), assignments can still be added and removed, while editing a quantity or a rate opens "Raise variation" instead of saving ([step 13](13-variation-after-confirmation.md)).

## Why

- An allocation places part of an item's quantity at a location; progress is recorded against allocations, and the item's value spreads over the locations through them ([domain model](../../domain-model.md), section 10.4, [ADR 0004](../../adr/0004-boq-centric-money.md)).
- Approval fixes the money of the contract: an item's description, unit, quantity and rate.
  Where the work is done is planning, not contract, so assignments stay open before, during and after approval ([ADR 0012](../../adr/0012-variations.md)).
- "Spread over many" splits the remaining quantity equally between the locations of one type under the one you choose; on a road it splits by chainage length instead.
- A quantity can only be placed once: the total assigned never exceeds the item's quantity.

## Known gaps

- Shortcut 85: quantities per location can also come from an Excel file ("Excel" > "Import allocations"), but only as plain allocations, and not into a confirmed BOQ ([shortcuts](../../shortcuts.md)).
- Shortcut 78: after each change the BOQ screen loads the whole BOQ again, which is slow on a very large BOQ ([shortcuts](../../shortcuts.md)).
