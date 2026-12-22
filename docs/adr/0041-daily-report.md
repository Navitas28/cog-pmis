# ADR 0041 - Daily report and daily notes, derived from progress

Date: 2026-12-17.
Status: accepted.

## Context

The product has progress entries, a schedule whose activities take their progress from linked work (ADR 0014), and a period report from snapshots (ADR 0017), but no report of one day's work.
The reference product (RDash) gives a daily report with work by section, photos, a daily log (today, blockers, tomorrow) and a chart of progress per day.
Two figures for "progress" would disagree sooner or later, so the report must not hold progress of its own.

## Decision

- **Derived on every read.** The report of a day is worked out from that day's progress entries, the schedule links, the active baseline and the progress as at the end of that day and the day before.
  No progress figure is stored for it (as for actuals and the forecast, ADR 0014).
  A correction made later is a new entry on its own day, so a past day's report does not change.
- **One source for both screens.** An activity's "done" in the report is the value-weighted share of its linked work, the same as on the Schedule page.
  The share of allocated value that no activity links to is shown, since that is why Schedule and Progress can differ.
- **Daily notes are the only new data.** `daily_notes`: one note per person per project per day, with today's work, blockers and tomorrow's plan as optional text, and photos attached through `media_links` (entity type `daily_note`).
  Anyone who records progress writes a note (module `progress`, `create`); the author, or someone who can edit projects, changes or removes it.
  Photos go through the note's own endpoints, which check that, so the general upload endpoint refuses this entity type like it does for snags.
- **No amounts.** The report holds quantities and percentages, so it needs no redaction by role.
- **PDF.** Rendered with pdfmake like the period report, with up to 12 photos as JPEG.
  A customer version leaves out blockers, open hindrances and AI observations.
- **Open hindrances** are of now, so the report gives them for today only.
- **Daily progress chart.** Points of the project done each day, by value, with the running total, on the Progress page; a click on a day opens its report.

## Consequences

- Nothing in the report can disagree with Progress or Schedule.
- Notes can be written for any day up to today, and photos have no caption yet (shortcut 145).
- The reports of old days stay as they were, unless entries were dated back into them.
