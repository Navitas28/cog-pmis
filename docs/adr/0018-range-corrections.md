# ADR 0018 - Range corrections: coverage is additions minus removals

Date: 2026-12-12. Status: accepted.

## Context

Linear work is reported as chainage ranges per layer and side, and coverage is the reported ranges merged (domain model 8.2).
A range could only be added (shortcut 17).
The only correction was a negative quantity with a reason, which lowered the quantity but left the stretch drawn as done on the map, so the map and the quantity disagreed.
Accepted AI observations over an observed stretch will need to add or remove coverage the same way (backlog D2).
How a removal is stored decides how coverage is read from every progress entry already recorded, so it is expensive to change later.

## Decision

- **A removal is a progress entry.** Progress stays append-only: a range correction is a new entry with the chainage range, side and a reason, flagged `removes_range`.
  Its quantity is the share of the allocation the removed covered length represents, as a negative number, never taking the allocation below zero.
  An addition likewise takes the share of the newly covered length, never above the allocated quantity.
  Coverage changes even when the quantity cannot (nothing left to take off, or nothing left to report), so such an entry has quantity zero and the map still follows it.
- **Coverage is computed, in order.** Coverage of an allocation is its range entries applied in the order they were recorded: an addition merges in, a removal cuts out, per lane (left and right).
  The order is a new identity column `seq` on progress entries, taken at insert time.
  `created_at` is the start of the transaction, so an update that waited on the allocation lock behind a correction would sort before it; `seq` does not.
  So a stretch removed and reported again is covered, and removing a stretch that was never covered changes nothing.
  The pure function is `coverageOf` in `apps/api/src/progress/chainage.ts`; the map, the quantity of a new range entry and a new removal all read it.
- **One path for every source.** `ProgressService.applyRangeChange(tx, ctx, projectId, change)` adds or removes coverage over a range for one BOQ item and layer, in the caller's transaction, with the source and an optional observation.
  Manual and adapter updates use it, and so does accepting a range-aware AI observation, with source `ai_accepted` and the observation, limited to the observed allocation (ADR 0006 revision 2).
- **API.** `POST /projects/:id/progress-entries` in range mode takes `action` (`add`, the default, or `remove`); `remove` needs a note.
  Entries in the response and the history carry `action` (`add`, `remove`, or null for an entry without a range).
  Removing where nothing is covered is a conflict (409), like reporting a stretch already covered.
- **A range belongs to a location** (added 2026-12-28).
  Range mode takes an optional `locationNodeId`, which limits the change to the allocations at that location and below.
  Two packages of one project can both start at 0+000, and a range without a location used to record the work at both, counting it twice.
  Without a location, or with one that still holds both, such a range is now a conflict (409) that names the locations; a range that means one place needs no location, so existing callers keep working.
  Locations clash when they part from each other in the tree and their chainage, or the work's, overlaps on a shared side (`chainageClashes` in `chainage.ts`).
  A location without a chainage of its own uses that of all the locations below it, whether or not they carry the item.
  Only work on the side of the range is compared, so an LHS range is accepted when a single package has LHS work.
  The API clips a range to the work at the location; the web form refuses a range that goes past the chosen location's chainage, so no part is dropped unseen.

## Consequences

- The quantity and the map agree after a correction, and the history keeps both the original range and its removal.
  They can still differ where quantity was also changed without a range (below).
- Coverage depends on the order of entries, so entries are never reordered or back-dated into coverage by their work date; the date of work stays what it is for the S-curve and periods.
  The history lists entries by date of work, so a back-dated correction can show below entries it was recorded after.
- A negative quantity without a range still exists for non-linear work and for linear work where the quantity alone was wrong.
  It lowers the quantity without changing coverage, as before.
