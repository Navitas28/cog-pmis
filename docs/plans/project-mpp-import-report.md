# Hands-on import of the sample schedule (plan F1)

Done on 14 Dec 2026 on the merged `project-import` branch, by the orchestrator, in a real browser.
The plan asked for this report in `docs/samples/`, but that folder is gitignored (customer files), so it lives next to the plan.
Screenshots were taken locally in `/tmp/f1/shots/` and are not committed, because they show the customer's file.

## Setup

- Local stack only: database `pmis_f1` on the Docker Postgres (port 5440), migrated and seeded, bucket `pmis-files-f1`, API on 3261, web on 5330, schedule converter from `docker compose` on 9095.
- The repo-root `.env` (Supabase) was overridden and never used.
- Signed in as the company admin (Anita Rao).
- Before the pass, `npm run check` passed (14 shared, 66 web, 753 API tests, 3 skipped that need the live converter) and the full `npm run e2e` passed (87 tests).

## What happened, step by step

### Upload

- `project.mpp` (0.6 MB) was uploaded from the New project page, "Create from a schedule file".
- Upload, conversion and classification took 2.2 s; no converter errors.

### Outline roles

- Suggested roles were right for both branches without any override: level 1 "Flora" activity only, level 2 BOQ group, level 3 BOQ item, level 4 location, level 5 sub-item.
- Level 4 explains itself: "22 of 92 name no known location, so they are taken as lines of the item above them" (footings, slabs and similar under concrete items).
- Totals: 22 locations (2 added to complete the tree), 59 draft BOQ items, 166 activities, 126 links, 123 activities to link to work.

### Preview

- Location tree: site and building added, Basement to Eleventh floor, Terrace, LMR, Tower A to E.
- "Tird floor" is not created: its work is placed at Third floor, with a typo note.
- "Eleven floor" inside "Tenth floor to Eleven floor" is flagged as a possible typo of "Eleventh floor".
- "Terrace" and "Terrace floor" are taken as one location.
- "Above Terrace (LMR, etc.)" is flagged as naming several floors and placed at LMR.
- 14 range names are listed (26 activities placed at the lower floor).
- 3 repeated BOQ names are flagged ("Columns & around columns - M40", "Beams - M20", "Slabs"); they are kept apart.
- The staging line is not flagged as BOQ-only any more; it is a sub-item like its siblings, which matches the file.
- Schedule card: 11 Dec 2026 to 5 Nov 2027, Standard calendar Monday to Friday, 8 hours a day, no holidays, baseline 1 from the file's baseline, 126 links.
- The assumptions list explains the later projected finish (the file starts before today, so unstarted work is projected from today, ADR 0014).

### Create

- Creating the project took 1.8 s and landed on project home with the Project setup widget.
- Setup widget: 1 of 8 done, 4 blocking (46 BOQ items with no rate, no quantity and no unit; no customer), 123 activities naming unallocated work, no holidays, 20 locations with no allocations.
- Project status: projected finish 8 Nov 2027, planned finish 5 Nov 2027, both labelled.

### Re-import of the same file

- Importing `project.mpp` again into the project its own import created gave 166 "No change", 0 new, 0 updates, 0 errors.
- This closes the open acceptance check in ADR 0026.

### BOQ Excel (Mantri Flora)

- The BOQ sheet must be picked by hand (the file opens on its ABSTRACT sheet); after that every column, including the five tower quantity columns, was matched automatically.
- Check rows: 354 new, 41 left out (notes and totals), 0 errors.
- Warnings are useful: the file's tower quantities do not add up to its total quantity for several rows (the PODIUM columns have no matching location), and rate-only rows are flagged.
- Pairing panel: 21 pairs proposed, 33 rows tie, 38 drafts not paired; the import button was blocked until the pairs were confirmed, with "Import without pairing" as the explicit alternative.
- After confirming, the import wrote 333 new items and 19 updates in under a second.
- Gaps after the import: 35 items with no rate, 51 with no quantity (rate-only rows from the file), 35 with no unit; 88% of value placed at locations.

### Revert

- Reverting the first project import was refused with "Allocations were added to the project after the import."
- A second project from the same file (FLORA-2) was created and reverted: it was archived and its import shows "Reverted".

### Primavera P6

- A project created from the P6 sample XER shows Activity IDs, WBS summaries by their WBS code ("TWR-01.SUB"), activity codes ("Floor: GF · Tower: A"), lags ("A1060SS+3d") and the file's Six day week calendar.

## What looked wrong

Fixed on the spot by a follow-up item (P4), in progress when this report was written:

1. The reverted, archived project still showed in the portfolio list, its project count and totals, the map and "Needs attention" ("Setup incomplete: 1 blocking data gap").
2. The planned S-curve on the schedule page spins forever when baseline 1 has no value (a project created from a schedule file).
3. The preview says issues are "never fixed on their own", but typos are now placed at the likely location.
4. The "Issues to check" tile reads "5" over "and 16 notes".
5. The import check table cuts off its Issues column at the dialog edge at 1440 px.
6. After confirming pairs, "Confirm 21 pairs" stays enabled with nothing left to confirm.
7. The schedule's Activities tile says 123 while the import created 166 activities (43 summaries), with no explanation.

Seen, not changed:

- Floors sit under the building, beside the towers, because the concrete tasks in the file never name a tower.
  The excavation work is per tower; the concrete work is per floor across the building.
- A sub-item code can skip numbers ("1.2.14.14 sloped slabs"), because codes come from the file's outline numbers and the floor lines in between became locations.
- Pairing reaches only part of the contract BOQ: the schedule names concrete by element ("Columns - M40"), the contract by grade with floors as sub-items ("M40 GRADE CONCRETE"), so most concrete drafts need hand pairing (shortcut 91).
- Every draft that is not paired stays beside the contract's own items until someone pairs or deletes it.

## Backlog

- Pairing by unit, location and sibling order to reach the concrete items (shortcut 91, backlog G3).
- A choice per typo in the preview, so a wrong automatic placement can be undone before the project is created (shortcut 92).
- Open the BOQ sheet of a workbook by default when its name says BOQ, instead of the first sheet.
