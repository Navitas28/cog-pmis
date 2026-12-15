---
id: "06b"
title: BOQ item categories and stage lists
track: walkthrough
routes:
  - /settings/stages
---

## Goal

A BOQ item's category picks the stages its progress is recorded by, and Company settings lists every category with its stages and weights.

## Role

The admin or the project manager of the project sets categories on the BOQ.
Any role that may view company settings reads "Progress stages" from "Company settings" in the sidebar: the admin, the project manager and the site engineer.

## Actions

1. Sign in as the admin, click "Company settings" and open the "Progress stages" tab.
2. Read the "Building projects" and "Road projects" cards and the note under them.
3. Open the project's "BOQ".
   In the "Category" column, double-click the cell of item 2.2 and choose "Structure".
4. Set 2.3 to "Structure", 3.1 and 3.2 to "Masonry", and 4.1, 4.2 and 4.3 to "Finishes".
   Leave the earthwork items (1.1.a to 1.2) and 2.1 without a category.
5. Open "Progress" and click "Record progress update".
   Under "Location", choose a floor of "Tower 1" and look at the "Stage reached" list of each item; close the drawer without saving ([step 08](08-progress.md) records progress).

## What you should see

- The subtitle "How progress is recorded by stage. The category of a BOQ item picks its stages; each stage counts for its weight of the work."
- "Building projects": "3 categories, and the stages of BOQ items without one.", with the rows "Structure", "Masonry", "Finishes" and "None" (marked "Default", "BOQ items without a category"), each with its numbered stages and weights.
- "Road projects": "No categories yet: every BOQ item uses the same stages.", with only the "None" row.
- The note "These lists come with the product and cannot be changed yet. Set the category of each BOQ item on the BOQ screen, or with a Category column when you import the BOQ."
- On "BOQ", the chosen names in the "Category" column, and the cells of the items left without one empty.
- In the progress drawer, item 2.2 offers "Shuttering (20%)", "Reinforcement (50%)", "Slab cast (90%)" and "De-shuttering (100%)" under "Stage reached".
- An item without a category, such as 2.1, offers "Started (50%)" and "Completed (100%)", and its line says "No category".

## Checks

- The stages and weights on "Progress stages" match [domain model](../../domain-model.md) section 9.2, and each list adds up to 100%.
- Sign in as the project manager, click "Company settings" in the sidebar and open "Progress stages": the same lists, read-only.
- The percentages in "Stage reached" are running totals of the weights, in stage order.
- Hovering an empty "Category" cell says "No category: progress uses Started / Completed".
- Hovering a group's "Category" cell says "New sub-items start with this category"; "Add sub-item" under that group fills in its category.
- The "Category" column takes only the listed categories and "None".
- After step 08 has recorded a stage on 2.2, choosing another category for it asks first: "Change the category?", with "Keep Structure" and a button to change it.
  Keeping it changes nothing; changing it keeps the recorded progress as it was, and later updates use the new stages.
- "Excel" > "Export Excel" writes a "Category" column with the names; importing the file back changes nothing.
- A file whose "Category" cell holds a name that is not a category is refused on that row, with the allowed names.
- A road project's BOQ has no "Category" column.
- The category can still be changed after the BOQ is approved; it is not part of the contract.

## Why

- Building work is reported the way the site sees it: a slab is shuttered, reinforced, cast and de-shuttered, and each stage counts for its share of the item's value ([domain model](../../domain-model.md), sections 9.2 and 12.3).
- An item without a category still records progress, as "Started" and "Completed", so nothing is blocked while categories are missing; the import says how many items have none ([step 05](05-boq-import.md)).
- Progress entries are never overwritten, so a category change applies to later updates only, and the person confirms it first.
- The lists belong to the building vertical pack, which is why roads have none yet and why every company sees the same weights.

## Known gaps

- Shortcut 89: categories, stage lists and weights are fixed in the product, the same for every company; road items always use "Started" and "Completed" ([shortcuts](../../shortcuts.md)).
