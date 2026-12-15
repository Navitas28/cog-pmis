---
id: "13"
title: Variation after confirmation
track: walkthrough
routes:
  - /projects/$projectId/variations
  - /projects/$projectId/variations/$variationId
  - /projects/$projectId/item-position
---

## Goal

Prove that a confirmed BOQ item changes only through an approved variation, and that the original quantity is kept beside the current one.

## Role

The admin raises and submits the variation; the project manager from [step 00](00-tester-setup.md) approves it.
Sign in with phone and one-time code as in step 00, one person per browser profile, so both can stay signed in.
Start from the building project after [step 10](10-people-and-boq-approval.md): the BOQ is approved, so its items read "Confirmed", and some quantities are assigned to locations ([step 06](06-assign-quantities.md)).
The default variation workflow has one step, "Project manager"; if Company settings > "Approvals" was changed for variations, the approver follows that instead.

## Actions

1. As the admin, open the project, then "BOQ".
2. Pick a leaf item with status "Confirmed", click its "Quantity" cell, type a higher quantity (for example 40 more than now) and press Enter.
3. The "Raise variation" dialog opens instead of saving.
   Under "First line" the item is fixed with the badge "Quantity change", and the effect box shows "<old> to <new>" with the change and its value.
4. Enter a "Title", choose a "Reason" (for example "Customer instruction"), optionally a "Customer reference", and click "Raise draft".
5. The page "Variation V-001" opens with "Status" "Draft".
   Optionally click "Add line" and add a "Rate change" or a "New item" on another item.
6. Click "Submit for approval": the dialog "Submit V-001 for approval" lists "Who decides" ("Project manager · Any project manager on the project").
   Click "Submit".
7. Go back to "BOQ" and find the item.
8. Open "Variations" in the project menu and read the tiles.
9. As the project manager, open the bell: "<admin name> gave you a task: Approve: Variation V-001: <title>".
   Open it, or open the variation and click "Open approval".
10. Optional, before deciding: on the variation page, the pencil on a line ("Approved values for <code>") records a different "Approved change" when the customer agreed to less, or "Reject this line; approve the others".
11. On the approval page click "Approve".
12. As anyone, open "BOQ", hover the item's quantity, then open "Item position" and find the item.

## What you should see

- After action 2 the grid cell goes back to the confirmed quantity; nothing was saved.
- After action 4 the toast "Draft variation V-001 raised".
- After action 6 the toast "Submitted for approval" and a banner "Waiting for approval" with "Submitted by <admin name>. Nothing changes on the contract until it is approved."
- After action 7 the item still shows the old quantity; its "Status" cell shows "Confirmed" with the pending change (for example "+40") in amber.
- After action 8 the tiles "Original contract value", "Approved variations", "Pending" (the change, with "1 waiting for approval"), "Rejected" and "Revised contract value"; V-001 is "Waiting for approval".
- After action 11 the variation reads "Approved", its "Approved change" tile says "Added to the revised contract value", and the lines show "Before", "Proposed" and "Approved" values.
- In "BOQ" the item shows the new quantity in violet, with the tooltip "Original <old>; changed by approved variations".
- In "Item position" the "Scope" columns read "Original" (the confirmed quantity), "Variations" (for example "+40") and "Current" (original plus approved).

## Checks

- "Revised contract value" equals "Original contract value" plus "Approved variations"; a draft is not counted anywhere until it is submitted.
- The amount in "Pending" moves to "Approved variations" after the approval.
- The submitter cannot approve: the admin opening the approval sees "You submitted this request, so someone else must decide it."
- A second admin could decide it, because an admin may decide any step whatever role it names ([ADR 0011](../../adr/0011-approval-engine.md)); they see it under "Approvals waiting" on the Portfolio but get no task, since the project manager is asked.
- A site engineer opening the approval sees "Only a project manager on this project or an admin can decide this step."
- A site engineer sees "Variations" but no "Raise variation" button, no money tiles and no "Value" column, and cannot decide the default step.
- Lower a quantity below what is assigned to locations and submit: it is refused with "<n> is assigned to locations, more than the new quantity <m>. Reduce the allocations first."
- "Reject" and "Ask for changes" need a comment; after a rejection the status is "Rejected" and the BOQ is unchanged; after "Ask for changes" the variation is a "Draft" again.
- "Cancel item" on a confirmed item raises a cancellation line; once approved the item reads "Cancelled" and stays in the BOQ, never deleted.
- When the approver records a smaller "Approved change", the variation still reads "Approved", and the line keeps both the proposed and the approved value.

## Why

Once the customer has confirmed the BOQ, its quantities and rates are a contract: they are never overwritten, only changed by an approved variation, so the original is always known ([ADR 0012](../../adr/0012-variations.md), [domain model 10.7](../../domain-model.md#107-variations)).
That is why the grid offers "Raise variation" instead of saving, and why the current quantity changes only at approval.
The approval engine never lets a person decide their own submission, an admin included ([ADR 0011](../../adr/0011-approval-engine.md)).
A quantity never drops below what is assigned to locations, so allocations always fit their item.
Work may start on a submitted line ahead of approval; "Item position" flags it as "ahead of approval" in red, and none of it is billed until approved.

## Known gaps

- Shortcut 40: no hold, delegate or withdraw; a submitted variation can only be approved, rejected or sent back ([shortcuts](../../shortcuts.md)).
- Shortcut 45: the variation reasons are a fixed list ([shortcuts](../../shortcuts.md)).
- Shortcut 46: variations exist only on the customer contract, not on vendor or subcontractor contracts ([shortcuts](../../shortcuts.md)).
- Shortcut 47: a rate change is valued over the item's whole current quantity in the contract value tiles, not only over work after its effective date ([shortcuts](../../shortcuts.md)).
