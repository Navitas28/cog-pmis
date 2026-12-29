---
id: "11"
title: Measurement book
track: walkthrough
routes:
  - /projects/$projectId/measurements
  - /projects/$projectId/measurements/$measurementId
---

## Goal

Prove that a measurement with a deduction adds up correctly, that it is never more than the reported progress, and that it counts as measured only once someone other than the person who measured approves it.

## Role

The admin measures and submits (the site engineer may do the same).
A role without create on the measurement book, such as the "Planning engineer" of the demo company, reads it but has no "Record measurement".
The project manager from [step 00](00-tester-setup.md) checks and approves, signed in on their own phone number.
Start from the project of [step 10](10-people-and-boq-approval.md): confirmed BOQ, work assigned to "Floor 1", and progress recorded there in [step 08](08-progress.md).

## Actions

1. As the admin, click "Measurement book" in the project menu, then "Record measurement".
2. Under "BOQ item at location", choose an item at "Floor 1" with at least 5 reported in step 08.
3. Leave "Measured on" at today.
4. Fill the rows, clicking "Add a row" for each new one:
   - "Slab": 4;
   - "Beams": 1.5;
   - "Opening": -0.5.
5. Click "Save draft".
6. On the measurement page, click "Submit for checking".
7. Open "Item position" in the project menu and find the item at "Floor 1".
8. Click "Log out", sign in as the project manager, and open the measurement from "Tasks" or from "Open approval" on its banner.
9. Click "Approve".
10. Open "Item position" again.

## What you should see

- The dialog "Record a measurement" says "It counts as measured once a checker approves it. Approved measurements never change; record a correction instead."
- "BOQ item at location" lists only work with reported progress, and a line says how much is reported, how much is already in the measurement book and how much can still be measured.
- The total reads 5 as you type.
- Under the rows: "Type the quantity measured in each row. A deduction, such as an opening, is a row with a negative quantity."
- After saving, a toast says "M-001 recorded as a draft" (the number counts up per project) and the page "Measurement M-001" opens with "Delete draft", "Edit" and "Submit for checking".
- The tiles read "Status" "Draft", "Quantity" 5 ("3 rows"), "Measured on" with your name, and "Value at current rate".
- After submitting, a toast says "Submitted for checking" and the banner reads "Waiting for a check" with "It counts as measured once approved, and the person who measured cannot approve it."
- The "Measurement book" list shows the entry with "Waiting for check"; the tiles read "Entries", "Approved", "Waiting for check" and "Drafts".
- Before approval, "Item position" shows no measured quantity for the item at "Floor 1".
- After approval, the status reads "Approved" and "Item position" shows 5 under "Measured".

- The "Ready to measure" card lists each place with a quantity reported on "Progress" that is not in the measurement book yet, with "Reported", "Already measured" and "To measure".
  "Measure" opens "Record a measurement" with the place and the quantity filled in, both still editable.

## Checks

- Report a quantity on "Progress" ("Quantity done"): it shows under "Ready to measure".
  Save a smaller measurement from it: the rest stays in the list, and deleting the draft or rejecting the measurement gives the quantity back.
- Progress reported by stage (over the API, or before stages left the form) never shows under "Ready to measure"; it is measured with "Record measurement".
- Type more than can be measured: the line turns red and "Save draft" stays disabled.
- If the progress is corrected to less while a measurement waits, approving it is refused with what is reported and what can still be measured.
- The total is the sum of the rows: 4 + 1.5 - 0.5 = 5.
- As the admin on the approval page, "Your decision" reads "You submitted this request, so someone else must decide it."
- If someone else submits a measurement you recorded, you still cannot approve it: "You recorded this measurement, so someone else must check it."
- If the project manager records and submits a measurement while they are the only project manager on the project, the admin is asked instead: the admin gets the task and can approve it, because an admin may decide any step, but never their own submission ([ADR 0011](../../adr/0011-approval-engine.md)).
  It is refused ("No one other than you can approve the step "Project manager" on this project. ...") only when nobody else, admin or project manager, could decide it.
- After submitting, "Edit" and "Delete draft" are gone: only a draft changes.
- On someone else's draft, "Edit" and "Submit for checking" need edit on the measurement book, and "Delete draft" needs delete: the project manager sees all three, the site engineer none.
- A correction is a new measurement whose total is negative; "Save draft" stays disabled until the note has at least 3 characters, and the list shows its status as "Correction, draft" with the quantity in red.
- A correction that takes off more than is approved at that place cannot be approved ("This correction takes more off than has been measured here, so it cannot be approved. Ask for changes instead.").
- A rejected measurement stays in the list, marked "Kept as a record; it never counts as measured."
- "Measured on" does not accept a date after today.
- If progress is corrected to less than what is already approved as measured, "Item position" flags it ("Measured more than reported").

## Why

- The measurement book is maker-checker: what counts as measured is verified by a second person ([domain model 13](../../domain-model.md#13-measurement-and-billing), [ADR 0013](../../adr/0013-measurement-book-and-running-bills.md)).
- Only approved measurements count as measured, by the day they were measured; bills are made from them ([step 12](12-running-bill.md)).
- Approved measurements never change; a correction is a negative measurement, the same append-only idea as progress ([domain model 12.1](../../domain-model.md#121-progress-values)).
- Normally certified is at most measured, and measured at most reported; measuring more than is reported is refused, and progress corrected below the measured quantity is flagged.
- The default checker is a project manager on the project; Company settings > "Approvals" changes it.
  An admin may check it as well, and the admin here could approve a site engineer's or project manager's measurement, just not their own.

## Known gaps

- Shortcut 52: measurements have no photos, and a measured chainage range is not drawn on the map ([shortcuts](../../shortcuts.md)).
- Shortcut 40: a submission cannot be withdrawn, and there is no hold, delegate or parallel step ([shortcuts](../../shortcuts.md)).
