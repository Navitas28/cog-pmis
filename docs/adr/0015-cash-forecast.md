# ADR 0015 - Cash forecast: basis per line, terms per bill, projected dates

Date: 2026-12-12. Status: accepted.

## Context

The cash flow forecast took actuals for closed months and re-spread the rest of the baseline over its remaining months (shortcut 20).
It ignored the payment terms on bills (ADR 0013) and the projected dates of the schedule (ADR 0014), so a credit-days change or a delayed activity did not move it, and nobody could tell how much of it rested on evidence.
Finance reads the forecast to plan borrowing, so what each line rests on, which terms it uses and how money is spread over months are expensive to change once people rely on the figures.

## Decision

- **Lines, each with a basis.** The forecast is a list of lines (`GET /projects/:id/cash-flow/forecast`), each with its expected cash date, amount, the gross amount and deductions behind it, the bill or activity it comes from, and its **basis** (`FORECAST_BASES` in `packages/shared`), strongest evidence first:
  - **certified**: what is outstanding on a certified bill (net payable minus receipts), on its due date: certification plus the bill's copied credit days;
  - **billed**: the net payable of a bill sent to the customer, at its claim date plus the bill's copied certification days plus its credit days;
  - **measured not billed**: approved measurements beyond the quantity on the last bill sent (certified quantity once certified, so uncertified quantity counts here again), valued as the next bill will value them (`valueOfQuantity`);
  - **planned**: work reported but not measured, and the rest of each allocation still to do.
  Retention released on a bill keeps the basis of the bill it was held on.
- **Terms.** A bill already made keeps the terms copied to it (ADR 0013); bills not made yet follow the contract's current terms.
  So raising the contract's credit days moves every future bill by that many days and no bill already made.
  A draft or submitted bill has not reached the customer, so its work is forecast as measured not billed under the current terms.
  Payment terms gain **certification days** (default 14), the days a customer is expected to take from a claim to its certificate; existing contracts and the terms copied to existing bills get the default (migration).
- **Billing cycle.** Future work is billed on the last day of the month it is done in; measured-not-billed and reported-not-measured work is on the bill at the end of the current month.
  Each future bill is certified after the certification days and paid after the credit days.
- **Deductions.** Each future bill line deducts retention at the current retention percent and advance recovery at the current recovery percent, until what is left of the advance after all bills made so far is recovered.
  Retention comes back in the release tranches of the terms (`retentionReleases`), at completion and at completion plus the defect liability period.
  Completion is the schedule's projected finish, else the project's planned end, else today.
  Retention held on bills not made yet is never released before the last of those bills is paid.
  Releases are not recorded as receipts yet, so each bill's retention stays expected until then (shortcut 62).
- **What is left to bill.** Per allocation, the allocated quantity; per BOQ item, never more than its approved quantity (pending variation quantity is never forecast, ADR 0012), filled measured first, then reported, then the rest in allocation order (`remaining-work.ts`).
  Confirmed items use their rate history; items of a draft BOQ are forecast at their quantity and rate as the contract they are expected to become; proposed and cancelled items forecast nothing.
  Measured work is valued at the rate in force on each measurement's date, the rest at today's rate.
  Approved quantity not allocated to any location is not forecast until it is allocated.
- **Projected dates.** Work still to do on an allocation is split between its linked activities by link weight (C6) and spread over each activity's projected start to finish (`ScheduleForecastService.forProject`) along its cost loading curve, from today on: what is left follows the rest of the curve.
  Links to activities without dates are left out of the split; an allocation on no dated activity is spread evenly from today to completion.
  So a delayed activity moves its remaining inflow to its projected months on the next read.
- **Overdue.** A certified bill not paid by its due date is expected today; a certificate later than expected is expected today and its payment the bill's credit days after.
  Both lines are flagged overdue; nothing is forecast before today.
- **Outflow.** The budget cost of work not reported yet, spread over the same projected dates and paid in the month the work is done, basis planned.
  There are no vendor bills, terms or commitments yet (shortcut 60).
- **Cash flow periods.** The forecast is cash: months before the current month are what was received and paid; the current month is what came in so far plus the lines expected in it; later months are their lines.
  The chosen actual basis (billed, certified, received) changes the actual row only.
  Each period also gives its inflow forecast split by basis, shown under the forecast row.
- **Exact money.** Every amount is a decimal string computed with `decimal` (BigInt), never a float.
  Spreading over months takes each month as the cumulative amount at its last day minus the cumulative amount before it, both rounded to the paisa from a whole-number share of days (a curve's share is rounded to a billionth first), so months add up to the amount exactly.
  The cash flow API now returns its amounts, including the baseline, as decimal strings.
- Nothing is stored: every read recalculates from bills, measurements, progress and the schedule.

## Consequences

- Finance sees how much of the forecast rests on certificates, claims, measurements and plans, and each line traces to a bill or an activity.
- Changing terms, recording progress, approving a measurement or moving the schedule changes the forecast immediately; past bills never move with the contract.
- The forecast runs the schedule calculation (twice, once inside the bill ledger) on every read; caching may be needed on very large programmes.
- Rounding of retention and advance recovery is per forecast line, so a future month's deductions may differ by paise from the bill that will be made.
- Monthly billing at month end and one customer contract per project (shortcut 61), outflow without vendor terms (shortcut 60) and retention releases without receipts (shortcut 62) are simplifications.
