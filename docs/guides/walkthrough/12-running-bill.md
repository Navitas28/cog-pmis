---
id: "12"
title: Running bill
track: walkthrough
routes:
  - /projects/$projectId/bills
  - /projects/$projectId/bills/$billId
---

## Goal

Prove that a running bill claims approved measurements on confirmed items, goes through approval, records the customer's certification with a reason where less was certified, and takes a receipt.

## Role

The admin makes the bill, records the certification and the receipt.
The project manager from [step 00](00-tester-setup.md) approves the bill.
The site engineer does not see this page's amounts (see Checks).
Start from the project of [step 11](11-measurement-book.md), with an approved measurement and a customer set on the project.

## Actions

1. As the admin, click "Running bills" in the project menu.
2. On "Payment terms", click "Edit terms", set "Retention" to 5 and click "Save terms".
3. Click "New bill", leave "Bill date" and "Measurements up to" at today, and click "Make the bill".
4. On the bill, lower the "Claimed" quantity of the line by 1, and click "Save claims".
5. Click "Submit for approval".
6. Click "Log out", sign in as the project manager, open the bill's approval (from "Tasks" or "Open approval" on the bill) and click "Approve".
7. Sign in as the admin again and open the bill.
8. Click "Record certification", fill "Certificate reference", lower the "Certified" quantity of the line, choose a reason under "Why less was certified", and click "Save certification".
9. Click "Record receipt", fill "Reference" and click "Record receipt".
10. Go back to "Running bills".

## What you should see

- The page "Running bills" shows the tiles "Claimed to date", "Certified to date", "Received", "Due from the customer" and "Retention held", and "No bills yet" before the first one.
- "Payment terms" reads a line such as "Certified in 14 days, 30 credit days, no retention, no advance", and after the edit "5% retention (50% at completion, 50% after 12 months)".
- The dialog "New running bill" says "Claims every approved measurement up to the date, within each item's approved quantity."
- After "Make the bill", a toast says "Running bill 1 made as a draft" and the bill opens.
- The bill's tiles read "Status" "Draft", "Up to date", "This bill", "Deductions" (retention) and "Net payable".
- "Lines" shows the item and location, "Measured", "Up to previous" 0, "Claimed" (editable while draft), "This bill" and "Amount".
- After submitting, a toast says "Submitted for approval" and the banner reads "Waiting for approval" with "The claim goes to the customer once approved."
- After approval, the status tile reads "Sent" with "Waiting for certification since" the date.
- While recording the certification, the card "Record the certification" shows "Certified on" and "Certificate reference", and the table gains "Certified" and "Short by"; the short line turns amber.
- After saving, a toast says "Certification recorded", the status tile reads "Certified", and "Short by" shows the uncertified quantity with its reason.
- "Record receipt" opens "Receipt for running bill 1" with "Amount received" filled with what is outstanding; after saving, a toast says "Receipt recorded".
- On "Running bills", the bill row shows "Certified", the "Received" column, and "Paid" under "Due"; the "Receipts" card lists the receipt.

## Checks

- "Net payable" is "This bill" less the deductions: 5% retention of "This bill" (claimed while sent, certified once certified).
- "Due" is the certification date plus the 30 credit days.
- A claim above the measured quantity is refused ("... the claim cannot be more than the N measured").
- "Submit for approval" stays disabled until changed claims are saved ("Save the claims first").
- The admin who submitted cannot approve the bill ("You submitted this request, so someone else must decide it.").
- "Save certification" stays disabled with the problem named until each short line has a reason; "Other" also needs a comment; certifying more than claimed is refused.
- The receipt cannot be more than is outstanding, nor dated before the certification.
- "New bill" is disabled while the latest bill is not certified ("Running bill 1 is not certified yet"); once it is, a second bill claims the quantity not certified on bill 1 again.
- A measurement on a BOQ item that is not confirmed gets a claim of 0: only approved quantity is billed.
- With no customer on the project, "New bill" is disabled and the data gap banner links to "Set the customer".
- Signed in as a site engineer, "Running bills" is not in the project menu, and a direct link says "Running bills are amounts your role does not see".

## Why

- Bills are cumulative: each line shows up to previous, this bill and up to date, so a customer correction on an earlier bill flows through by itself ([domain model 13](../../domain-model.md#13-measurement-and-billing), [ADR 0013](../../adr/0013-measurement-book-and-running-bills.md)).
- A bill claims only approved measurements ([step 11](11-measurement-book.md)), within the item's confirmed quantity ([step 10](10-people-and-boq-approval.md)), at the rate in force on each measurement's date; quantity on submitted variations is never claimed.
- Claimed and certified are kept apart, and less certified than claimed needs a reason from the certification reasons setting; the rest is claimed again on the next bill.
- Payment terms are copied to each bill when it is made, so changing the terms never rewrites a bill already made.
- The bill is approved inside the company before it goes to the customer; nobody approves their own submission ([ADR 0011](../../adr/0011-approval-engine.md)).

## Known gaps

- Shortcut 50: no tax (GST) on bills ([shortcuts](../../shortcuts.md)).
- Shortcut 53: item-rate bills only, and one bill open at a time ([shortcuts](../../shortcuts.md)).
- Shortcut 62: retention releases are not recorded ([shortcuts](../../shortcuts.md)).
- Shortcut 40: a submitted bill cannot be withdrawn, and there is no hold, delegate or parallel step ([shortcuts](../../shortcuts.md)); the approver does get a task with a notification, although the shortcut's text says otherwise.
