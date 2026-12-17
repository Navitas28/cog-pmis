# ADR 0033 - Snags: proof, maker-checker closure, tasks for assignment

Date: 2026-12-16.
Status: accepted.

## Context

Handover needs a list of defects with proof that each was fixed (domain model 15).
RDash, the reference product the owner asked us to match, does this with: a snag with a code, title, description, location, expected date of closure and photos; assignment to a vendor; "Mark resolved" with a photo of the fix and remarks, or "not applicable"; then the raiser closes it or returns it to unresolved; and a report with before and after photos, with tiles for open, open resolved and closed.
How the states, the proof and the closing rule work is expensive to change once customers hold months of handover records.

## Decision

- **Three states:** `open`, `resolved` (marked fixed, waiting to be checked), `closed`. Sending a fix back, or reopening a closed snag, returns it to `open`.
- **Two resolutions:** `fixed` needs a photo of the fix taken into the system since the snag was last sent back.
  `not_applicable` needs remarks only.
  Both need remarks and both are checked.
- **Maker-checker, without the approval engine.** Closing needs `approve` on the `snags` module and is refused to the person who recorded the fix, whatever their role.
  One check by one person needs no configurable workflow; if a customer wants several steps, snags can be added to the approval engine (ADR 0011) then.
- **History is appended, never overwritten:** `snag_events` keeps every step with its note, so a second attempt does not erase the first.
- **Assignment is a task.** An assigned open snag has a task for the assignee, with the snag's title, description (after what still needs doing, once sent back) and expected date of closure; a resolved one a task for a checker (the raiser if their role may close, else a project manager), due `SNAG_CHECK_DAYS` (3) days after it was marked fixed.
  Notifications, emails and overdue reminders come from ADR 0022 unchanged.
  These tasks are managed by the snag (ADR 0034): they follow its edits and cannot be changed by hand.
  The check can be given to someone else who may close snags (`POST .../snags/:id/checker`).
  Marking a fix is refused when no one but the person marking it may close snags on the project, so a fix never waits unseen.
  A task the snag no longer needs (unassigned, a fix sent back) is cancelled, not deleted.
- **Photos are media** (ADR 0008) linked as `snag` (the defect) and `snag_fix`, served only through the snag's endpoints so the `snags` permissions apply.
- **A responsible company and a follow-up person are separate.** Vendors do not sign in yet, so the company is who must fix it and the assignee is the team member who gets it done.

## Consequences

- Deleting an open snag removes its photos and comments and cancels its open tasks; a closed one stays on record.
- A location with snags cannot be removed.
- The PDF and Excel reports are built on each download from the current records; they are a list as of today, not a frozen document.
  The Excel sheet is built by `entityWorkbook` (ADR 0021) from `SNAG_EXPORT_DEFINITION`, an export-only definition with no entity key: headers and number formats come from it, dates are real dates, and a field given a sensitivity tag later loses its column for roles without it.
  The PDF with photos stays its own.
- `POST /api/v1/projects/:projectId/media/uploads` accepts `progress_entry` only.
  Before this change that was the only entity type it knew, so no existing client is refused; the new `snag` and `snag_fix` types are answered with a 400 there and go through the snag's own endpoints, which check the snag permissions.
  The endpoint stays open to adapters for progress photos.
