# ADR 0017 - Period report: activity snapshots and PDF generation

Date: 2026-12-12. Status: accepted.

## Context

Period close froze figures per allocation only (ADR 0007, shortcut 27): no activity dates or progress, no measured quantity, and no report.
The period report goes to the customer as well as to the team, so it must never leak money in the customer version, and it must give the same figures every time it is generated, even after late entries.
How reports are produced (server or browser, stored or regenerated) and what a snapshot holds are expensive to change once customers have months of reports.

## Decision

- **Measured and budget rate in the allocation snapshot.**
  Closing a period freezes the approved measurement book quantity dated up to the period's last day (`measuredQuantities`, ADR 0013) and the item's budget rate next to the rate.
  The frozen-values trigger covers both.
  Snapshots taken before this change have no measured quantity (null) and are shown as "-".
- **Activity snapshots.**
  Closing also writes one row per activity to `period_activity_snapshots`: WBS, name, summary flag and order; status; planned dates from the baseline the period opened with (the activity's own planned dates when it is not in that baseline); actual and projected dates; delay; critical flag; and four shares in percent - planned by period end, done in the period, done by period end and measured by period end.
  Dates and status come from the schedule calculation (ADR 0014) as it stood at the end of the period's last day: only progress dated up to that day counts, actual dates recorded on activities without linked work count only if they are on or before that day, and the data date is the day after.
  Dependencies and the planned dates of activities outside the baseline are read as they are at close.
  The delay is measured against the active baseline at close, like the AI estimate (ADR 0007).
  Shares weigh each linked allocation by its value split by link weight (ADR 0005), capped at the allocation's quantity; planned share comes from the frozen baseline slices.
  Activity snapshots have no editable fields: a trigger rejects every update.
  An activity with period history cannot be deleted (no cascade), like an allocation.
- **Same code for open and closed periods.** The period screen's API returns activity figures computed live for an open period (as at today until the period ends) and read from the snapshot for a closed one, through the same functions (`liveActivityFigures`, `snapshotActivityFigures`).
- **Report from the snapshot only, regenerated on every download.**
  `GET /projects/:id/periods/:periodId/report?version=internal|customer` builds the PDF from the period's snapshots; open periods have no report (409).
  Nothing is stored: the snapshot is frozen and the document carries the close time as its creation date and nothing that depends on when it is generated, so the figures never move and the bytes stay the same while names and reviews are unchanged.
  Item, location, project and customer names, labels and the variance review are read live (activity names are frozen with their snapshot, because a schedule re-import can change or drop them): renaming an item changes its label in the report, and a reason recorded at review appears once recorded.
- **Two versions.**
  The internal version adds rate, achieved amount, budget cost and margin per item, money totals and the recovery actions; it is for project managers and admins.
  The customer version shows quantities, dates, percentages and the variance reason only; recovery actions are free text written for the team, so they stay internal.
  It is built from a copy of the data with rates and budget rates removed, so no code path can print money into it; tests extract its text and check that no rate, amount, cost or margin appears.
  Progress shares in both versions are weighted by value, but the weights never appear; a reader comparing several shares could at most infer relative sizes of work, which the customer already knows from the contract.
- **PDF engine: pdfmake in the API process.**
  pdfmake (MIT, maintained, built on PDFKit) lays out tables with repeated header rows and page breaks from a declarative document, runs in Node without a browser, and embeds the Roboto font it ships, so the rupee sign and the location separator render.
  It is told to read no URLs and only its own font files.
  Rejected: a headless browser (Puppeteer or Playwright printing an HTML page) - a heavy runtime dependency in the API container and slower per report; plain PDFKit - every table, wrap and page break by hand.

## Consequences

- A period closed before this change has no activity rows and no measured column in its report; its other figures are unchanged.
- Very large projects (thousands of allocations) produce long reports, rendered in the request; if that becomes slow, the same document can be rendered by a background job and stored, keyed by period and version, without changing its content.
- Labels in the report follow the project's terminology (ADR 0003) as it is when the report is generated.
