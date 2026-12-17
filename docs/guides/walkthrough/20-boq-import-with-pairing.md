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
2. Choose the contract file `tamarind-grove-contract-boq.xlsx` (from "Sample files" on this guide), the invented contract BOQ of the project from step 18, numbered its own way (A1, B2 ...).
3. Check the matched columns under "Match columns" (sheet "Contract BOQ", 16 data rows) and click "Check rows".
4. Read the pairing panel, click "Review pairs" and look at the "Match" and "Why" columns.
5. Draft 3.1 "Brick masonry" is marked "Tie": choose "C1: Brick masonry 230 mm thick in CM 1:6" in its "Row in the file".
6. Click "Confirm 13 pairs".
7. Click "Import 13 rows".
8. Back on BOQ, read the banner and the tiles.

## What you should see

- Before pairing, the tiles read 16 "New BOQ items" and 0 "Updates": every row of the contract has a code the project does not use.
- The panel title "13 draft BOQ items have codes the file does not use", with the badges "0 confirmed", "12 proposed", "2 rows tie" and "1 not paired".
- A proposed pair shows "NN% match" and why, for example 1.1 "Excavation for foundations" with A1 at "87% match", "Names match: 2 of 2 words, at the start. Parents paired: A with 1".
- The tied line 3.1 shows "Tie" and "Equally good: C1, C2. Choose the row."; after the hand choice it shows "Your choice" and "690 m3 at ₹6,150.00".
- While pairs are not confirmed, "Import N rows" is disabled, with the note "N pairs are not confirmed yet. Confirm them, or import without pairing." and the button "Import without pairing".
- After confirming, the toast "13 pairs confirmed. The rows above show what they change.", the badges "13 confirmed", "0 proposed" and "0 not paired", and the tiles 3 "New BOQ items", 10 "Updates" and 3 "No change".
- After the import, the toast "Imported: 3 new, 10 updated, 3 unchanged.", and no BOQ item is left without a rate, quantity or unit.
- The tiles read "BOQ value" ₹4.50 Cr ("12 BOQ items, 4 groups") and "Assigned to locations" 0% ("Share of value placed").
- On the project home, the "Project setup" card reads "Nothing blocks work. The warnings below make figures more complete.", with "2 warnings" and "6 of 8 checks passed".

## Checks

- A paired draft keeps its code and name and takes the row's unit, quantity and rate.
- The groups pair too (A with 1, B with 2 ...), and keep the drafts' codes and names.
- The 3 new items are the rows the programme never names: A3 "Disposal of surplus earth", B5 "Reinforcement steel" and the 115 mm masonry C2, the row of the tie that was not chosen.
- The import is in "Excel" > "Import log", and can be reverted there while nothing uses its records.

## Why

- Ties are never guessed: repeated names and near-equal matches need a hand choice, so a wrong pair is never made silently.
- The contract numbers its items its own way, not by the schedule's outline numbers, which is why pairing exists at all.
- Facts: [demo script](../../demo-script.md) section 2a, "BOQ import with pairing"; [domain model 20.2](../../domain-model.md#202-excel-import) for the import wizard and revert.

## Known gaps

- Shortcut 91: pairing is one row to one draft, by code, then by name with the parents as context, then by hand; units, quantities and locations are not used, and pairings are not remembered for the next file ([shortcuts](../../shortcuts.md)).
- Backlog Phase G ([backlog](../../backlog-shortcuts.md)) holds the plan to pay this back.
