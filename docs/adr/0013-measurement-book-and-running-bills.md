# ADR 0013 - Measurement book, payment terms and cumulative running bills

Date: 2026-12-12. Status: accepted.

## Context

Contracts carried only a retention percent and cash records were project-level amounts with no bill behind them (shortcut 13).
There was no measurement book, so the measured quantity between reported and certified did not exist (shortcut 27, the measured part).
ADR 0004 says bills are cumulative with claimed and certified quantities per line, and that contracts carry payment terms the cash forecast applies.
Bills are commercial records customers and auditors read years later, and the cash forecast (backlog C5) and period snapshots (C7) read them, so how bills store their quantities, amounts and terms is expensive to change.

## Decision

- **Measurement book** (`measurements`): one entry per allocation, measured on a date, with dimension rows (nos, length, breadth, height, multiplied exactly) or a quantity written directly; a deduction is a row with negative nos.
  The API computes the quantity (`measurementQuantity` in `packages/shared`).
  A negative total is a correction and needs a note; an approved correction may not take an allocation below zero.
  Entries are an approvable record type (`measurement`, ADR 0011), default one step by a project manager, so the person who measured never checks their own work (maker-checker).
  Drafts are edited by their author or a project manager; submitted entries are locked; approved entries never change; a rejected entry is kept and never counts; a request for changes returns it to draft.
  **Measured quantity** is the sum of approved entries dated on or before a day: `measuredQuantities(db, tenantId, projectId, asOf)` in `apps/api/src/billing/measured.ts`, used by bills, the item position view, and period snapshots.
- **Payment terms** are a JSONB object on the contract (`contracts.payment_terms`, validated by `paymentTerms` in `packages/shared`): credit days from certification to receipt, retention percent, retention release tranches (percent of the retention at completion or at the end of the defect liability period, adding up to 100), defect liability months, mobilisation advance and its recovery percent.
  `retention_percent` moved into the terms (migration) and the column is gone.
  The terms are **copied to each bill when it is created** (`running_bills.terms`), so changing the contract never rewrites a past bill: a later credit-days change moves only later bills.
- **Cumulative running bills** (`running_bills`, `running_bill_lines`): one line per allocation, holding up-to-previous (the previous bill's certified up-to-date quantity and amount), claimed up-to-date, and certified up-to-date quantity and amount, with a certification reason and comment when certified below the claim.
  "This bill" is always up-to-date minus up-to-previous; it is computed, never stored.
  Because claims are cumulative, quantity the customer did not certify is claimed again on the next bill without any carry-forward record, and a customer's correction of an earlier bill flows through the next one.
- **What may be claimed.** A new bill takes every allocation with approved measurements up to its measured-up-to date (or certified before), and claims what is measured.
  Claims of an item never add up to more than its approved quantity (`VariationsService.itemTerms`, ADR 0012): quantity waiting on a submitted variation and proposed items are never billed, and since certified quantity cannot exceed the claim, never certified either.
  A claim cannot exceed the measured quantity of its line.
  Approved quantities are checked again when the bill is submitted, in case a variation was decided meanwhile.
- **Valuing cumulative quantity.** A line's up-to-date amount values its approved measurements first in, first out, each at the rate in force on its measurement date (`rateOn`); a correction comes off the latest measured work; quantity beyond the measurements is valued at the rate in force on the measured-up-to date (`valueOfQuantity` in `bill-math.ts`).
  So a rate change approved with an effective date applies to work measured from that date, and a back-dated rate reaches earlier work through the next bill's up-to-date amount.
  All bill arithmetic uses exact decimals and rounds amounts to the paisa, half away from zero; nothing is floating point.
- **Deductions** per bill (`billTotals`): retention is the copied percent of this bill's amount (given back when this bill is negative); advance recovery is the copied percent of a positive bill amount, up to what is left of the advance after earlier certified bills; net payable is this bill minus both.
  Tax is not applied yet (shortcut 50).
  Gross amounts, deductions and net payable are kept on the bill and recomputed from its lines whenever the claim or the certificate changes; once certified, they are frozen.
- **Lifecycle.** Draft (claims editable, can be deleted) > submitted (internal approval through the engine, record type `running_bill`, default one project manager other than the one who prepared it) > claimed (sent to the customer) > certified (the customer's certificate recorded, with its date and reference).
  A rejected or returned submission goes back to draft, because nothing has left the company.
  Only one bill per contract is open at a time: the next bill starts once the previous one is certified, so up-to-previous is always a certified figure.
  Certification is recorded by a project manager; it is the customer's decision written down, not an approval, so it does not go through the engine.
  A certification recorded by mistake can be undone on the latest bill (ADR 0032).
- **Certification reasons** are a settings list (`certificationReasons`, ADR 0010) with the same rules as variance reasons: keys are fixed, labels editable, a reason used on any bill is retired rather than removed.
  Each reason may require a comment.
  Default (product owner, backlog C3): not jointly measured, quality issue or rework, exceeds approved quantity, rate under dispute, documents pending, and other (needs a comment).
- **Receipts** are cash records (`cash_transactions`, direction `in`, basis `received`) linked to the bill they settle (`bill_id`); receipts against a bill never exceed its net payable.
  A receipt without a bill (a mobilisation advance) needs a note.
  Billed and certified are no longer cash records: they come from bills.
  The migration deletes the inflow rows on those bases, which were generated demo history without a bill behind them (no API ever wrote them), and a check constraint allows only `received` for inflow.
  Payments to vendors stay project-level outflow records until vendor bills exist (shortcut 51).
- **Money position and cash flow.** Billed is each contract's latest claim up to date, certified its latest certificate up to date, receivable the net payable of certified bills minus receipts against them, retention held the retention of certified bills (`billing/money.ts`).
  In cash flow actuals, each bill counts its increase on the previous bill (billed on its bill date, certified on its certification date), so cumulative bills are never counted twice.
  The **default actual basis** is received for inflow and paid for outflow (product owner, open question 9).
- **For the cash forecast** (C5): `BillsService.ledger(ctx, projectId)` lists every bill oldest first with its copied terms, bill, claim and certification dates, due date (certification plus the bill's credit days), gross, retention, advance recovery, net payable, receipts, outstanding, and the retention release tranches with their dates (completion is the schedule's projected finish, else the project's planned end).
- **Item position** adds measured, claimed (latest bill sent to the customer) and certified (latest certified bill) quantities per allocation and item, the certified amount, and flags certified beyond measured (normally certified <= measured <= reported, domain model 12.1).

## Consequences

- Every receipt traces to a bill, every bill line to an allocation and its approved measurements, and every amount to a rate in force on a date.
- Bills keep their terms and frozen totals, so reports and the forecast reproduce past bills exactly after terms, rates or measurements change.
- One open bill at a time keeps the cumulative chain simple; a customer who certifies bills out of order is not supported.
- Received amount per BOQ item is not split from bill-level receipts, so the item position view shows certified, not received, per item.
- Lump-sum milestone contracts, tax on bills, vendor bills and payments linked to them, and photos on measurements come later (shortcuts 50 to 53).

## Amendment 2026-12-29 - never more measured than reported, and quantities only

Product owner decision.
A measurement could exceed the progress reported at its place, or be recorded where nothing was reported, and was only flagged on the item position.

- Measurements that are not rejected never add up to more than the progress reported at their allocation (`checkReported` in `measurements.service.ts`), checked on saving, submitting and approving.
  All progress entries count, stages and accepted AI percents with their share, so projects reported by stage before this can still be measured.
- Corrections (negative totals) are not limited, and give room only once approved.
- Entries already approved are not touched. Progress corrected to below what is already approved is still allowed, and flagged on the item position.
- The measurement form takes a description and a quantity per row, and the progress form a quantity per item or a chainage range.
  The API keeps accepting dimensions and stages, for integrations, Photon and existing records.
