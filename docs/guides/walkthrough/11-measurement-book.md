---
id: "11"
title: Measurement book
track: walkthrough
routes:
  - /projects/$projectId/measurements
  - /projects/$projectId/measurements/$measurementId
---

## Goal

Prove that a measurement with dimensions, a typed quantity and a deduction adds up correctly, and that it counts as measured only once someone other than the person who measured approves it.

## Role

The admin measures and submits (the site engineer may do the same).
A role without create on the measurement book, such as the "Planning engineer" of the demo company, reads it but has no "Record measurement".
The project manager from [step 00](00-tester-setup.md) checks and approves, signed in on their own phone number.
Start from the project of [step 10](10-people-and-boq-approval.md): confirmed BOQ, work assigned to "Floor 1", and progress recorded there in [step 08](08-progress.md).

## Actions

1. As the admin, click "Measurement book" in the project menu, then "Record measurement".
2. Under "BOQ item at location", choose a Cum item at "Floor 1" (for example "2.2 RCC M25 ... - Floor 1").
3. Leave "Measured on" at today.
4. Fill the rows, clicking "Add a row" for each new one:
   - "Slab": "Dimensions", Nos 1, Length 10, Breadth 8, Height 0.15;
   - "Beams": "Dimensions", Nos 4, Length 8, Breadth 0.3, Height 0.45;
   - "Opening": "Dimensions", Nos -1, Length 2, Breadth 1.5, Height 0.15;
   - "Extra": choose "Quantity" under "Entry" and type 0.5.
5. Click "Save draft".
6. On the measurement page, click "Submit for checking".
7. Open "Item position" in the project menu and find the item at "Floor 1".
8. Click "Log out", sign in as the project manager, and open the measurement from "Tasks" or from "Open approval" on its banner.
9. Click "Approve".
10. Open "Item position" again.

## What you should see

- The dialog "Record a measurement" says "It counts as measured once a checker approves it. Approved measurements never change; record a correction instead."
- Each row shows its quantity as you type: 12, 4.32, -0.45 (in red) and 0.5; the total reads 16.37 Cum.
- Under the rows: "Nos is how many identical pieces (empty counts as 1); dimensions left empty are not counted. Choose Quantity under Entry to type a total instead. A deduction, such as an opening, is a row with negative nos."
- After saving, a toast says "M-001 recorded as a draft" (the number counts up per project) and the page "Measurement M-001" opens with "Delete draft", "Edit" and "Submit for checking".
- The tiles read "Status" "Draft", "Quantity" 16.37 Cum ("4 rows"), "Measured on" with your name, and "Value at current rate".
- After submitting, a toast says "Submitted for checking" and the banner reads "Waiting for a check" with "It counts as measured once approved, and the person who measured cannot approve it."
- The "Measurement book" list shows the entry with "Waiting for check"; the tiles read "Entries", "Approved", "Waiting for check" and "Drafts".
- Before approval, "Item position" shows no measured quantity for the item at "Floor 1".
- After approval, the status reads "Approved" and "Item position" shows 16.37 under "Measured".

## Checks

- The total is the sum of the rows: (1 x 10 x 8 x 0.15) + (4 x 8 x 0.3 x 0.45) - (1 x 2 x 1.5 x 0.15) + 0.5 = 16.37.
- As the admin on the approval page, "Your decision" reads "You submitted this request, so someone else must decide it."
- If the project manager records and submits a measurement while they are the only project manager on the project, the admin is asked instead: the admin gets the task and can approve it, because an admin may decide any step, but never their own submission ([ADR 0011](../../adr/0011-approval-engine.md)).
  It is refused ("No one other than you can approve the step "Project manager" on this project. ...") only when nobody else, admin or project manager, could decide it.
- After submitting, "Edit" and "Delete draft" are gone: only a draft changes.
- On someone else's draft, "Edit" and "Submit for checking" need edit on the measurement book, and "Delete draft" needs delete: the project manager sees all three, the site engineer none.
- A correction is a new measurement whose total is negative; "Save draft" stays disabled until the note has at least 3 characters, and the list shows its status as "Correction, draft" with the quantity in red.
- A correction that takes off more than is approved at that place cannot be approved ("This correction takes more off than has been measured here, so it cannot be approved. Ask for changes instead.").
- A rejected measurement stays in the list, marked "Kept as a record; it never counts as measured."
- "Measured on" does not accept a date after today.
- If the approved measured quantity is more than the reported progress, "Item position" flags it ("Measured more than reported").

## Why

- The measurement book is maker-checker: what counts as measured is verified by a second person ([domain model 13](../../domain-model.md#13-measurement-and-billing), [ADR 0013](../../adr/0013-measurement-book-and-running-bills.md)).
- Only approved measurements count as measured, by the day they were measured; bills are made from them ([step 12](12-running-bill.md)).
- Approved measurements never change; a correction is a negative measurement, the same append-only idea as progress ([domain model 12.1](../../domain-model.md#121-progress-values)).
- Normally certified is at most measured, and measured at most reported; a break of that order is flagged, not refused.
- The default checker is a project manager on the project; Company settings > "Approvals" changes it.
  An admin may check it as well, and the admin here could approve a site engineer's or project manager's measurement, just not their own.

## Known gaps

- Shortcut 52: measurements have no photos, and a measured chainage range is not drawn on the map ([shortcuts](../../shortcuts.md)).
- Shortcut 40: a submission cannot be withdrawn, and there is no hold, delegate or parallel step ([shortcuts](../../shortcuts.md)).
