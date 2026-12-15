---
id: "08"
title: Record progress
track: walkthrough
routes:
  - /projects/$projectId/progress
---

## Goal

Prove that progress is recorded by stage or by quantity, with photos, and that every update is a new entry that never overwrites an earlier one.

## Role

The admin from [step 00](00-tester-setup.md).
The project manager or the site engineer on the project records progress the same way (both have it by default).
Start from the project of [step 07](07-schedule-import.md), with a frozen baseline and BOQ items assigned to "Floor 1" to "Floor 5" of "Tower 1".
Have one JPEG photo taken with a phone (with location on) at hand.

## Actions

1. Click "Progress" in the project menu.
2. Click "Record progress update".
3. Leave "Date of work" at today and choose "Floor 1" under "Location".
4. For an item with a category (for example a "Structure" item from [step 06b](06b-categories-and-stages.md)), choose a stage under "Stage reached".
5. For another item, type a quantity under "Or quantity done", for example 12.5.
6. Click "Add photos" and add the phone photo.
7. Click "Save".
8. In "Progress by location", hover "Floor 1" and click the "+" button ("Record progress at Floor 1").
9. For the same quantity item, type 5 and click "Save".
10. Record once more at "Floor 1": type -2 for the same item, fill "Reason for the correction *" (for example "Double counted on Monday") and click "Save".
11. Click the "Floor 1" row.
12. Click the photo thumbnail in the update.

## What you should see

- The drawer is titled "Record progress update" with the line "Each update is added to the history; nothing is overwritten."
- "Location" lists only locations that have work assigned under them.
- Each item at the location shows its code and name, "done / total" with its unit, a bar, and "Stage:" with the stage reached ("Not started" at first).
- "Stage reached" offers only the stages after the one reached, each with its cumulative share, for example "Shuttering (20%)" and "Reinforcement (50%)"; an item with no category offers "Started (50%)" and "Completed (100%)" and says "No category".
- Choosing a stage greys out "Or quantity done" for that item, and typing a quantity clears the stage.
- After saving, a toast says "Progress update saved: 2 entries, 1 photo".
- The tiles read "Achieved", "Planned by today" ("From the active baseline"), "Ahead or behind" in points and "Latest update" with your name and "Floor 1".
- The "S-curve" card shows planned and achieved lines.
- "Floor 1" shows a percentage with a bar and a dark planned mark; the tower and the building above it move too.
- "Updates at Floor 1" lists each entry with its item, "+12.5" and the unit, the date, a "Site update" badge and your name; the correction shows "-2" in red with the reason in quotes.
- The photo viewer shows the photo with when it was taken and its coordinates when the photo carries them.

## Checks

- The quantity item now has three entries (+12.5, +5 and -2), and its "done / total" in the drawer reads 15.5.
- The first two entries are still there after the correction: nothing was edited or replaced.
- Typing more than the quantity left is refused with "... only N ... is left to report".
- A negative quantity without a reason is not sent: the reason field is required.
- "Date of work" does not accept a date after today.
- On "Schedule", the activity linked to that floor's work now has an actual start and its "Done vs planned" moved.
- On the project "Overview", the progress figure moved off zero.
- With a role that has no progress create (a custom role), the "Record progress update" button and the "+" buttons are gone.

## Why

- Reported progress is the sum of its entries, never an editable field; a correction is a new entry with a reason ([domain model 12.2](../../domain-model.md#122-progress-entry)).
- A stage is turned into a quantity by the stage weights of the item's category ([domain model 12.3](../../domain-model.md#123-stage-based-progress)); Company settings > "Progress stages" lists them ([step 06b](06b-categories-and-stages.md)).
- Percentages are weighted by value, so a floor holding more BOQ value moves its tower more.
- Progress is refused while a BOQ item it touches has no quantity or no unit ([ADR 0026](../../adr/0026-project-import-and-data-gaps.md)).
- Time and position come from the photo's own data, not from the browser.

## Known gaps

- Shortcut 89: categories, stage lists and weights are fixed in code for every company; "Progress stages" only shows them ([shortcuts](../../shortcuts.md)).
- Shortcut 55: activities with no linked work get no actual dates from progress ([shortcuts](../../shortcuts.md)).
- Shortcut 32: crossing a variance threshold only flags it on screen; no task or alert is made ([shortcuts](../../shortcuts.md)).
