# ADR 0014 - Schedule calculation: calendars, constraints and actuals

Date: 2026-12-12. Status: accepted.

## Context

Dependencies were imported and shown, but nothing was calculated: no projected dates, slack, critical path or delay, and activity actual dates were not set from progress (shortcut 15).
The cash forecast (C5) and the period report (C7) need projected dates per activity.
How dates are counted, which plan dates bind the forecast and how recorded work overrides the plan decide every projected date and every delay figure, so they are expensive to change once customers read them.

## Decision

- **Pure calculation.** `apps/api/src/schedule/schedule-calc.ts` runs a forward and a backward pass over finish-to-start, start-to-start, finish-to-finish and start-to-finish links with lag.
  It reads no database and no clock and is unit tested against hand-worked networks.
  `ScheduleForecastService.forProject` loads the schedule, the links, the active baseline and the progress, runs it, and returns per activity: status, actual dates, projected start and finish, slack, critical flag and delay.
  Other modules (the cash forecast, period snapshots) call that service; nothing is stored, so the forecast always follows the latest progress, corrections and imports.
- **Working calendars.** A calendar is a set of working weekdays and a holiday list; a holiday either falls on one date or on the same day every year.
  Calendars are a tenant setting (`calendars`, ADR 0010) and a project picks one (`scheduleCalendar`), defaulting to the tenant's choice.
  Unlike other settings, a project cannot override the calendar list itself; the API refuses it.
  The built-in default is a six-day week (Monday to Saturday) with Republic Day, Independence Day and Gandhi Jayanti every year.
- **Working days.** Durations, lags and slack count working days of the project's calendar.
  An activity's duration is the number of working days between its planned start and finish, at least one.
  Projected dates always fall on working days; a planned date on a day off moves to the next working day for a start and to the previous one for a finish.
- **Constraints.**
  The data date is today at the site (project timezone); work not started cannot start before it.
  The planned start of work not started acts as "start no earlier than": the forecast never pulls work ahead of the plan, because imported plans hold gaps (resource levelling, sequencing) that their links do not explain.
  There are no other constraint types and no deadlines, so slack is never negative; the project end is the latest projected finish.
- **Actuals override the plan.**
  For an activity with linked work, actual start is the first day work was recorded on any linked allocation, and actual finish is the day the last linked allocation reached its quantity (within 0.1%, so rounded entries still finish).
  Activities without linked work keep the actual dates recorded on them.
  A finished activity keeps its actual dates and is out of the slack and critical path.
  A started activity keeps its actual start; its remaining duration is the planned duration times the share not done (by value of linked work), or the planned duration less the working days elapsed when no share is known, and it runs from the data date.
  Links into a started activity only hold its finish (finish-to-finish, start-to-finish); its start already happened.
- **Summaries and loops.** Summaries span their activities.
  A link on a summary applies to each activity under it.
  Imports refuse dependency loops; should one exist anyway, its links are ignored and the activities are reported.
- **Delay** is calendar days between the projected (or actual) finish and the baseline finish, measured from the last working day of the baseline finish; without a baseline, against the current planned finish.
  The project delay compares the latest projected finish with the latest baseline finish.
  Slack is in working days, delay in calendar days: slack is how much work time an activity can lose, delay is how late a date is.

## Consequences

- A delayed start of one activity moves every successor and the project finish on the next read, including after accepted AI observations and corrections.
- Seeded and imported plans with gaps between linked activities show slack rather than a critical chain; the critical path is the work whose slip moves the projected finish.
- Changing a calendar or a project's choice moves projected dates and slack immediately, but never a frozen baseline.
- The forecast is recalculated per request; at current schedule sizes (hundreds of activities) this is a few milliseconds.
  Very large programmes may need a cached forecast invalidated on progress and schedule writes.
- Per-activity calendars, other constraint types, elapsed-day lags and a screen to record actual dates of work without linked allocations are left out (shortcuts 55 to 58).
