---
id: "05"
title: BOQ Excel import wizard
track: walkthrough
routes:
  - /projects/$projectId/boq
  - /projects/$projectId/imports
---

## Goal

A BOQ in a customer's own Excel layout comes in through the import wizard, every row checked before anything is saved, and the import can be reverted from the Import log.

## Role

The admin or the project manager of the project.
The site engineer cannot import.

## Actions

1. Open the project and click "BOQ" in the project menu.
   The screen says "No BOQ yet".
2. Click "Import Excel" (on a BOQ that already has items, the same wizard is under the "Excel" menu > "Import BOQ items").
   The wizard "Import BOQ items from Excel, PDF or photo" opens on "Drop your Excel, PDF or photo file here".
3. Click "Choose file" and pick `sample-building-boq.xlsx`, downloaded from "Sample files" on this guide.
4. On "2. Match columns", check the line above the columns: the sheet "BOQ" and "Headers on row 4", because the file has a title and a blank row above its headers.
5. Check the matched columns: "Code" from "Item No.", "BOQ item" from "Description of Item", "Unit" from "Unit", "Quantity" from "Qty" and "Rate" from "Rate (Rs)".
   Look at "First rows of the file" below them.
6. Click "Check rows".
7. Read the tiles and the warning, then click the "No change (1)" filter and read row 12.
8. Click "Import 17 rows".
9. Open the "Excel" menu > "Import log".
10. On the import's row, click "Revert", read the dialog "Revert this import?" and click "Revert import".
11. Back on "BOQ", import the same file again (actions 2 to 8) so the next steps have a BOQ.

## What you should see

- On "3. Check and import": "New BOQ items" 17, "Updates" 0, "No change" 1 and "Errors" 0 with "Every row can be imported".
- A warning: "12 BOQ items have no category, so their progress uses Started / Completed. Set it in a Category column (Structure, Masonry, Finishes) or on the BOQ screen."
- Under "No change (1)", row 12 marked "Left out" with "Total or tax row" (the "Sub Total - Earthwork" line).
- After "Import 17 rows", the message "Imported: 17 new, 0 updated, 1 unchanged." and the BOQ tree: groups 1 to 4, item 1.1 with the sub-items "1.1.a" ("Ordinary soil"), "1.1.b" and "1.1.c", every item "Draft".
- The tiles "BOQ value" ₹3.84 Cr with "12 BOQ items, 5 groups", "Confirmed" 0%, "Assigned to locations" 0% and "Items still to assign" 12.
- On "Import log": the file, "BOQ items", your name, the status "Imported", "17 new, 1 unchanged" and a "Revert" button.
- After "Revert import": the message "Import of sample-building-boq.xlsx reverted: 17 removed, 0 restored.", the status "Reverted" with your name, and an empty BOQ again.

## Checks

- Item 1.2 carries the line under it, "including watering and compaction", as its description: a row with no code and no numbers belongs to the item above.
- The amount of each item is quantity x rate, and the parents add up their sub-items; the file's own "Amount (Rs)" column is only used to check the rows, never saved.
- Importing the same file again with nothing changed shows "No change" for every row and the button "Nothing to import".
- Edit one rate on the BOQ screen after the import, then try "Revert": it is refused with "This import cannot be reverted:" and the item's code "was changed after it."
- Once quantities are assigned to locations ([step 06](06-assign-quantities.md)), "Revert" is refused with the reason, because work now hangs on those items.
- "Download template" in the wizard gives an Excel file headed with the columns the import reads.
- Sign in as the site engineer: the "Excel" menu offers only "Export Excel", with no import and no "Import log".

## Why

- Customers send BOQs in their own layouts, so the wizard finds the header row, matches columns by their headers and shows every problem before anything is saved ([domain model](../../domain-model.md), section 20.2, [ADR 0021](../../adr/0021-metadata-framework.md)).
- Rows match existing items by "Code", so a corrected file can be imported again to update them; letter codes under an item ("a", "b") become its sub-items ("1.1.a").
- Subtotal and total rows are left out on purpose, so the BOQ value is never counted twice.
- Only items without sub-items carry quantity and rate; group totals are calculated ([domain model](../../domain-model.md), section 10.2).
- Every import is logged with the file as uploaded, and can be reverted as a whole while nobody has changed or used its records since.
- The category warning is not an error: without a category an item still records progress, as "Started" and "Completed" ([step 06b](06b-categories-and-stages.md)).

## Known gaps

- Shortcut 85: an import adds and updates items but never removes items missing from the file; a wrong import is reverted as a whole, and draft items are deleted one by one ([shortcuts](../../shortcuts.md)).
- Shortcut 77: a checked import that was never confirmed stays in the log for ever and cannot be resumed from it, only from the wizard that checked it ([shortcuts](../../shortcuts.md)).
- Shortcut 87: there is no grid editor for bulk changes; edit cells on the BOQ screen, or export, edit and import again ([shortcuts](../../shortcuts.md)).
