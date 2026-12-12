# ADR 0012 - Variations: original and current values, revision records

Date: 2026-12-12. Status: accepted.

## Context

Editing the quantity or rate of a confirmed BOQ item overwrote it and set the status `change_requested`; the agreed value survived only in the audit log (shortcut 10).
Confirmed items could not be cancelled (11), items added after confirmation were plain draft items (12), and re-importing a BOQ either overwrote confirmed values or, with different codes, added a second set of items (8).
ADR 0004 says a confirmed contract's quantities and rates are never overwritten and change only through variations.
Billing (backlog C3) will bill against the current approved quantity and rate per item, so how current values are kept is expensive to change later.

## Decision

- **Original and current values on the BOQ item.**
  `original_quantity` and `original_rate` are set when the item is confirmed (BOQ approval, ADR 0011) and never change.
  `quantity` and `rate` stay the item's **current** values: original plus approved variation lines.
  Keeping the existing columns as current means every reader (cost loading, baselines, periods, cash flow, position) sees approved values without change.
  Only the variation approval hook writes them for confirmed items; draft items are still edited directly.
  Non-tendered items have no original values: their original quantity counts as zero.
- **Item statuses:** draft, requested (BOQ submitted), confirmed, proposed (a new item on a submitted variation) and cancelled.
  `change_requested` and `cancellation_requested` are gone: changes and cancellations are variation lines.
- **Variations** (`variations`, `variation_lines`) belong to the project's upstream contract and are numbered per contract (V-001).
  A line is a quantity change (+ or -), a rate change with an effective date, a new non-tendered item, or a cancellation.
  Lines keep proposed and approved values; an approver of the pending step may record different approved values, or reject single lines, before approving (the variation is then Partly approved).
  Variations are an approvable record type (`variation`) in the approval engine, default workflow one step by a project manager.
  Steps with a minimum amount compare the gross size of the change (sum of absolute line values), so large reductions also go up.
- **Valuing lines.** Lines apply in order against the item as it stands: a quantity change at the current rate, a rate change over the current quantity, a new item at its quantity and rate, a cancellation at minus the item's value.
  Each line records the item's values before it (`before_quantity`, `before_rate`) at submission and again at approval.
  So original value plus approved line values equals current quantity times current rate exactly (`variation-values.ts`, exact decimals through BigInt, never floating point).
- **Contract value report:** original (confirmed items at original values), approved, pending (lines of submitted variations), rejected, and revised (original plus approved). Drafts are not counted.
- **Rules on lines:** only confirmed leaf items change; a cancelled item never changes again; quantity never drops below zero or below what is assigned to locations, and a cancelled item must have no allocations (reduce instead).
  Rate changes on an item go forward in time: an effective date may not be before the last approved one, so the latest approved rate is also the rate in force.
- **Work ahead of approval** (product owner decision, open question 11): at submission new items are created as Proposed, and allocations may use quantity increases waiting on submitted variations.
  The item position view shows original, approved variation, current and pending quantity, and flags allocated or reported quantity beyond the current quantity as "ahead of approval".
  Nothing on a pending line is billable: `VariationsService.itemTerms` returns the approved quantity and rate per item (a proposed item has approved quantity 0 and is not billable) and `rateOn(terms, date)` gives the rate in force on a date.
  If a variation is rejected, a proposed item without allocations is removed; one with allocations is kept as Cancelled, so the work stays visible.
  When an increase is rejected or approved smaller, allocations placed ahead of it stay and the item keeps its "ahead of approval" flag until they are reduced or another variation covers them: that is the work at risk, and it is never billable beyond the approved quantity.
- **Confirmed BOQ is fixed.** Once any item of the contract is confirmed, items are added only through variations, and confirmed items cannot be edited, deleted or set back to draft.
  Draft items left from before confirmation still go through BOQ submission.
- **BOQ revisions** (`boq_revisions`): every import is recorded with its number, mode, file and counts.
  On a BOQ that is not confirmed, an import updates and adds items and keeps items missing from the file.
  Revision 2026-12 (backlog F1c): imports run on the import engine (ADR 0021), one revision per committed batch, linked to it; the "replace" mode is gone (shortcut 85): a wrong import is reverted as a whole, and draft items are deleted on the BOQ screen.
  On a confirmed BOQ nothing on the contract changes: quantity and rate differences and new codes become one draft variation (source `import`), linked from the revision.
  Differences are taken against the current values plus changes already waiting on submitted variations, so an import never repeats them. Budget rates (internal, not on the contract) are still updated.
  Reverting such an import deletes its draft variation; once that variation is submitted the import cannot be reverted.
- **Migration:** existing confirmed values become original values; no history variations are created.
  Items in `change_requested` get their confirmed values back from the audit log (the `before` of the first edit out of confirmed) and the overwritten edits become a draft variation "Changes made before variations" per contract, for the project manager to submit or delete.
  Without an audit entry the current values are kept as original. `cancellation_requested` becomes confirmed.
  Allocations placed up to an edited, higher quantity then exceed the confirmed quantity and are flagged "ahead of approval" until the draft variation is approved or they are reduced.
  The draft variation is not a history variation: nothing in it is applied.

## Consequences

- Current values stay where every module already reads them; original values and line history explain how they got there.
- C3 builds bills on `itemTerms` and `rateOn`, and blocks billing on pending lines by using approved quantities only.
- Variation reasons are a fixed list, downstream variations and links from recoverable excesses do not exist yet, and a rate change is valued over the whole current quantity rather than the work after its effective date (shortcuts 45 to 47).
