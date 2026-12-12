# ADR 0007 - Period snapshots

Date: 2026-12-11. Status: accepted.

## Context

Period review (domain model 12.6) compares plan, target and achieved every month or week.
Reports and dashboards must be regenerable exactly, and periods must compare honestly, even when late progress updates are dated inside a closed period or BOQ quantities and rates change later.
How a period is stored is expensive to change once customers have months of history.

## Decision

- A project has at most one open period at a time.
  The first period may start in the past (the period containing a chosen date); each later period starts the day after the previous one ends.
  A period can be closed only after its last day.
- Opening a period stores a proposed target per allocation: the baseline plan for the period, capped at the work left at its start.
  The project manager adjusts targets while the period is open.
  The period records the baseline active when it opened, and its plan always comes from that baseline, so freezing a new baseline mid-period never moves it.
  A period opened before any baseline has no plan.
- Achieved is the sum of progress entries dated inside the period, from every source (site, import, AI accepted).
- Closing writes one snapshot row per allocation: allocated quantity, rate, plan in the period, plan cumulative, target, achieved, cumulative, and the AI estimate.
  A database trigger rejects any change to these values; only the variance reason, recovery action and task link can change afterwards.
  Snapshots do not cascade from allocations: an allocation with period history cannot be deleted, and BOQ re-import keeps such allocations.
  The AI estimate frozen is the one current at close, not as of the period's last day.
- Closed period figures are always read from the snapshot, open period figures are always computed live, through the same code.
- A recovery action is a task linked to the allocation and the period, so the next review lists the previous period's actions with their status.

## Consequences

- Late entries dated in a closed period move cumulative progress but never the closed period's figures; the next period's "done before" includes them.
- Value-weighted totals use the rate frozen at close, so a later rate change does not rewrite history.
- An entry dated inside the period that commits while the close runs may miss the snapshot; it still counts in cumulative progress.
- Activity-level snapshots and measured quantities were added later as an additive change (see the addendum).

## Addendum 2026-12-12 - activity snapshots, measured quantity and the period report

Closing a period now also freezes the measured quantity and budget rate per allocation, and one snapshot row per activity (dates, status, delay and shares as at the period's last day).
The period report is generated from these snapshots, in an internal and a customer version.
Details in ADR 0017.
