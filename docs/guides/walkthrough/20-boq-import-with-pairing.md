---
id: "20"
title: BOQ Excel import with pairing
track: project-import
routes:
  - /projects/$projectId/boq
---

## Goal

The customer's contract BOQ is imported into the project from [step 18](18-new-project-from-a-schedule-file.md), and its rows are paired with the draft BOQ items the schedule made, so the activities stay linked.

## Role

The project manager.

## Actions

1. Open "BOQ", then the "Excel" menu > "Import BOQ items".
2. Choose the contract file `docs/samples/Mantri Flora - Finalised - JMC - 18.05.06.xls` (a real customer file, gitignored: ask the team for it).
3. The file has several sheets: pick the one that holds the BOQ by hand in the sheet list ("Sheet: ...").
4. Check the matched columns under "Match columns" and click "Check rows".
5. Read the pairing panel, click "Review pairs" and look at the "Match" and "Why" columns.
6. For every line marked "Tie", choose its row by hand in "Row in the file" (or leave it "Not paired").
7. Click "Confirm N pairs"; when pairing a group proposes new pairs under it, review and confirm again until nothing is proposed.
8. Click "Import N rows".
9. Back on BOQ, read the banner and the tiles.

## What you should see

- The panel title "N draft BOQ items have codes the file does not use", with the badges "21 proposed" and "33 rows tie" (and "confirmed" and "not paired" counts).
- A proposed pair shows "NN% match" and why, for example the share of words that match and which parents are paired.
- A tied line shows "Tie" and "Equally good: .... Choose the row."; after a hand choice it shows "Your choice".
- While pairs are not confirmed, "Import N rows" is disabled, with the note "N pairs are not confirmed yet. Confirm them, or import without pairing." and the button "Import without pairing".
- After confirming, the toast "N pairs confirmed. The rows above show what they change.", and the rows show as updates of their drafts.
- After the import, the gaps read "35 BOQ items have no rate", "51 BOQ items have no quantity" and "35 BOQ items have no unit".
- The "Assigned to locations" tile reads 88% ("Share of value placed").

## Checks

- A paired draft keeps its code and name and takes the row's unit, quantity and rate.
- A draft left unpaired stays as it was, beside the contract item: in this file "General Excavation" tied, so draft 1.1.1 stayed a draft and EXV-001 came in as a new item.
- "Add rates" now lists the remaining items; price one in the grid and watch the count drop; once none is left the grid says "Nothing left to fix here".
- The import is in "Excel" > "Import log", and can be reverted there while nothing uses its records.

## Why

- Ties are never guessed: repeated names and near-equal matches need a hand choice, so a wrong pair is never made silently.
- More items lack a quantity than before (51 against 46): the contract file has rate-only rows, which come in as new items with no quantity.
- The contract numbers its items its own way, not by the schedule's outline numbers, which is why pairing exists at all.
- Facts: [demo script](../../demo-script.md) section 2a, "BOQ import with pairing"; [domain model 20.2](../../domain-model.md#202-excel-import) for the import wizard and revert.

## Known gaps

- Shortcut 91: pairing is one row to one draft, by code, then by name with the parents as context, then by hand; units, quantities and locations are not used, and pairings are not remembered for the next file ([shortcuts](../../shortcuts.md)).
- Backlog Phase G ([backlog](../../backlog-shortcuts.md)) holds the plan to pay this back.
