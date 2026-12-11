# ADR 0004 - BOQ-centric scope, work and money

Date: 2026-12-11. Status: accepted.

## Context

Contractors on measured (item-rate) contracts lose margin and cash when progress, customer bills, vendor bills and variations are tracked separately.
Claims get disputed, vendors are paid for quantities that cannot be billed, and scope changes live in email.
The domain model already linked progress to an allocation (BOQ item at a location), but money records were loosely defined.

## Decision

- Every scope, work and money record references an allocation or a BOQ item: progress entries, measurements, running bill lines, work order lines, vendor bill lines, variation lines.
  Cost that belongs to no BOQ item references a cost code instead.
- A confirmed contract's quantities and rates are never overwritten.
  Changes come only through variations; current values are original plus approved variation lines.
- Running bills and vendor bills are cumulative, and running bill lines keep claimed and certified quantities separately.
- Downstream excesses over budget are resolved as recoverable (linked to a customer variation) or absorbed (approved margin leakage).
- Contracts carry payment terms, and the cash forecast applies them.
- The item position view is derived from these records and never stored.

## Consequences

- Scope, work and money reconcile line by line, which gives itemised evidence for bills and an honest cash forecast.
- Material orders do not map to single BOQ items; they link to resources and cost codes, and reach items through rate analysis.
- Editing confirmed BOQ items becomes a variation workflow, which is slower for users than direct edits but keeps the contract baseline intact.
- Day 1 and Day 2 tables stay as they are; the changes are additive (see `../roadmap.md`).
