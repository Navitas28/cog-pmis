# ADR 0005 - Baselines freeze cost loading per allocation

Date: 2026-12-11. Status: accepted.

## Context

Planned progress comes from the active baseline (domain model 11, 12.6): the plan is never edited during a period.
Cost loading turns an activity's linked BOQ value into planned value over its dates.
Two things can move a plan after it is frozen if only activity dates and totals are kept: links between activities and allocations change, and one allocation can be linked to several activities (for example shuttering and casting of the same slab).
Planned progress is needed per location (roll-up, map colours, period targets), not only for the whole project.

## Decision

- Freezing a baseline writes one row per activity and allocation (`baseline_allocations`) with the planned quantity and value, next to the frozen activity dates (`baseline_activities`).
- An allocation linked to several activities is split evenly between them, so its value is counted once.
- Planned value at a date for any allocation, location or project is computed only from these frozen rows: value x the share of the activity's frozen dates elapsed (linear cost loading).
- Allocations that are part of a frozen baseline cannot be removed.
- Earlier baselines are kept; one baseline is active.

## Consequences

- Re-linking activities or re-importing the schedule never moves a frozen plan; it changes the next baseline only.
- Planned progress per location is cheap and exact, and period snapshots can read it directly.
- An uneven split (for example 60% to casting, 40% to shuttering) needs a weight per link later; the table already holds the planned quantity per row, so that is an additive change.
- Existing baselines were backfilled from the links at migration time (migration 0002).
