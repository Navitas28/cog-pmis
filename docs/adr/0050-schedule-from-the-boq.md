# ADR 0050 - Building the schedule from the BOQ

Date: 2026-12-28.
Status: accepted.

## Context

A schedule came only from a file (Excel, MS Project, Primavera P6).
Some customers send a BOQ and no programme, so their project had no activities and no planned progress.
A BOQ says what is to be done and how it is grouped; it says nothing about when, or in what order.

## Decision

- **An extra way to start, beside the import.** Every BOQ item that is not cancelled becomes an activity with the item's code and name; groups become summaries. No dependencies and no baseline are made, because the BOQ holds neither.
- **Overall dates, nothing invented.** The person gives a tentative start and end, prefilled from the project's dates. Every item gets the whole period; dates can be changed per item or for a whole group before saving, inside the overall dates.
  The product owner chose this over laying items out in sequence, evenly or by amount: a guessed order would look like a plan.
- **Only while the project has no activities.** The product owner's choice. It is checked again under the import lock when saving, so of two people saving at once one is refused.
- **Through the import engine.** The activities are a derived batch (`ImportsService.createDerivedBatch`), so saving is all or nothing, shows in the import log and can be reverted. No new write path and no migration.
  The preview (`GET /projects/:projectId/schedule/from-boq`) saves nothing; saving (`POST` to the same path) sends back the preview's revision, and is refused when the BOQ changed in between.
- **Linked to the whole item.** Each activity names its own item as linked work, and links to the work already assigned.
  It also takes work assigned later, not only the first time as other activities do, as long as its links are still all of the item's. Links someone chose by hand are never added to.
- **The dates say they are tentative.** The schedule page shows a note until a baseline is frozen or a schedule is imported. It is worked out from the import log (the last saved activity batch is one the API made outside a project import), so nothing new is stored.
- **Dates are edited on the schedule page.** Asked for by the product owner once the first schedule was built, since tentative dates are there to be changed, and open to every schedule, imported ones too.
  "Edit dates" opens the planned dates of every activity; a summary's date changes everything under it. Saving (`PATCH /projects/:projectId/activities/dates`, edit on schedules) is all or nothing, works out the summaries again and writes one audit entry per activity.
  Frozen baselines keep their dates, and the note stays: only a baseline or an import says the dates are settled.
- **Permissions.** Create on schedules, as for an import, and view on the BOQ.

## Consequences

- Items added to the BOQ later do not reach the schedule by themselves (shortcut 185).
- An import whose activities had their dates edited since cannot be reverted until the dates are put back, as for any record changed after its import. A later import of a schedule file writes its own dates over edited ones.
- A schedule file can still be imported on top. Rows match by WBS code, which here is the item code, so a file with other codes shares none; the import asks whether to override this schedule or rebase it (ADR 0047).
- Codes that cannot make a schedule stop the save with the reason: two that differ only in case, longer than 60 characters, or placing items under an item that has work of its own. A code holding a comma or semicolon is not linked by itself, with a warning.
- Any other activity batch the API builds itself without a parent import would be taken for a BOQ build; it needs its own mark first (`boqScheduleBatch`).
