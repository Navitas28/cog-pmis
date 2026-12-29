# ADR 0047: An import over an existing schedule asks: override or rebase

Status: accepted, 2026-12-29

## Context

An import updated the activities whose WBS code it matched, added the others and never removed any.
A schedule built from the BOQ (ADR 0046) has the BOQ's codes, so a planner's file with its own codes landed beside it and left two schedules in one.
A revised file that drops activities had the same problem in small.
The product owner's team decided that the import asks what to do.

## Decision

- **The import asks when the project has activities.** Neither answer is chosen beforehand. It holds for every schedule import, whatever the existing activities came from. A file that says just what is there has nothing to ask.
- **Override** removes every activity and adds the file's, after a confirmation with the number removed.
- **Rebase** shows each difference and the person settles it: activities missing in the file (keep or remove, which has to be chosen), changed ones (the file's values, or the old ones) and new ones (add or leave out). Nothing is saved before that.
- **Matching stays by WBS code** (Activity ID for Primavera P6). When no code matches, the screen says that Override usually fits better.
- **Activities in use are never removed.** In use means in a baseline or a closed period's report, progress on linked work, actual dates, observations, tasks or comments: the reasons that already stop a revert. One of them rules out Override, with the reason; in a rebase it stays, and so do the summaries above it.
- **In the import engine, not beside it.** An adapter that has `remove` and `inUse` gets the question; so far only activities do. Removed records are rows of the batch (action `delete`, numbered after the file's rows, counted in `import_batches.delete_count`) and keep a full copy, so a revert brings back the same activities with their ids, links and dependencies.
- **Checked again when saving.** The choice carries a fingerprint of the activities it was made about; if any was added or removed since, nothing is saved. An override whose file cannot stand on its own (rows without a name, which were changes to old activities) is refused too.
- **Permissions.** Removing needs edit on schedules besides create, as schedules have no delete action.
- **The API default is unchanged.** A commit without `replace` still updates and adds, so other callers and the batches the API builds itself keep working.

## Consequences

- Migration 0020 adds the count and allows the action; existing batches are untouched.
- An override gives every activity a new id, even one with the same code. That is why it is refused once anything hangs on them.
- A revert is refused when the code of a removed activity was used again since.
- The removed activities are not listed in the import log, only counted (shortcut 181).
- BOQ items missing from a BOQ import can use the same way later (shortcut 85).
