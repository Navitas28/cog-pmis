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

## Addendum 2026-12-12 - Cost loading curves and link weights (backlog C6)

Contractors plan some work heavier at the start (mobilisation, excavation) or at the end (finishes), and one allocation is often shared unevenly between activities (shuttering and casting of one slab).

- Four curves: linear, front-loaded (1 - (1 - t)^2 of the value once a share t of the time has passed), back-loaded (t^2) and S-shaped (3t^2 - 2t^3), in `packages/shared/src/cost-curves.ts`.
  Time is counted in whole calendar days as before, so a linear plan gives exactly the figures it gave before.
- A curve can be set on an activity (`activities.cost_curve`) or per BOQ item category in the settings (`costCurvesByCategory`, ADR 0010), matched ignoring case.
  The activity's curve wins, then the category's, then linear.
- Each activity-allocation link has a weight (`activity_allocations.weight`, default 1); an allocation's value is split by weight over the sum of its weights.
- Freezing writes the resolved curve on every `baseline_allocations` row (`cost_curve`) and splits quantity, value and cost by weight.
  Every reader (S-curve, cash flow, home screens, item position, period targets, location roll-up, activity list) loads each row along its own frozen curve.
  An activity whose allocations froze with different curves is planned as their value-weighted mix.
- Changing a curve, a category curve or a weight changes nothing until the next freeze; existing baselines were frozen linear and stay so (the column defaults to `linear`).
- The progress curve can be read for any baseline of the project (`GET /progress/curve?baselineId=`), so the schedule screen can compare an earlier baseline with the active one.
