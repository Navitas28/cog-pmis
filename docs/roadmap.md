# Roadmap - First Working Model

Goal: a working model for customer demos within 5 days (started 2026-12-11).
Must-have items are built first and must pass their acceptance checks.
Stretch items start only after all must-have checks pass.
Shortcuts taken along the way are listed in `shortcuts.md`.

Demo data: one building project ("Whitefield Residences", 2 towers) and one road project ("SH-17 Widening", km 0+000 to 24+000).
Real pilot files replace the sample files as soon as the product owner provides them.

## Must-have

### Day 1 - Foundations

- Repo, npm workspaces, Docker Postgres with PostGIS and `ltree`.
- Core schema: tenant, identity, membership, party, portfolio group, project, location node (tree + linear range + geometry), BOQ item (tree), allocation, activity, baseline, progress entry, observation, label, audit log.
- Login with email and password; 3 fixed roles (admin, project manager, site engineer).
- App shell: sidebar, project switcher, label helper.
- Seed: one tenant, users for each role, one building and one road project with locations.

Acceptance:
- Log in as each role; see the portfolio with both projects.
- A user from a second seeded tenant sees no data from the first.

### Day 2 - Project setup

- Create project with Building or Road choice; vertical pack config drives node types and labels.
- Location editor: tree for buildings (copy a floor N times); chainage segments and layers for roads.
- BOQ Excel import with column matching, validation preview and sub-items from item codes.
- BOQ grid view with hierarchy; Draft to Confirmed status.
- Allocation of leaf items to locations (building) or chainage range and layer (road).

Acceptance:
- Upload the sample building BOQ, map columns, see errors before saving, save, see the item tree with roll-up totals.
- Allocate an item across two towers; unallocated quantity shows correctly.
- Same for the road BOQ with chainage ranges.

### Day 3 - Schedule and progress

- Schedule import from Excel and MS Project XML; activities linked to allocations.
- Baseline freeze; cost loading to planned value per month.
- Daily progress entry: building by stage or quantity, road by layer and chainage range; photo upload.
- Roll-up of progress by weight (value) up the location tree.

Acceptance:
- Import the sample schedule, freeze baseline, see the planned S-curve.
- Enter progress on a floor and on a road range; project progress and S-curve update.

### Day 4 - AI and dashboards

- Photon observation API (`POST /api/v1/observations`) with idempotency and validation; sample observation generator.
- Review queue: accept (creates `ai_accepted` progress entry) or reject with reason.
- Variance between reported and AI estimate per location.
- Item position view (domain model 13.3) with the scope and work columns: original, current and allocated quantity, planned, reported, AI estimate.
  Money columns appear as billing and procurement land.
- Project dashboard: physical S-curve (plan, achieved), cash flow table and chart (baseline, actual, forecast; monthly, quarterly, yearly).
- Road map view: alignment coloured by layer progress. Building floor-stack view coloured by progress.

Acceptance:
- Post a sample observation that disagrees with site progress; variance appears; accept it; progress changes with source "AI accepted".
- Cash flow table matches the cost-loaded baseline and recorded actuals.

### Day 5 - Review, polish, ship

- Period review: set target, close period (frozen snapshot), variance list with reason and recovery task.
- Portfolio home for director; project home for project manager.
- Playwright tests for the main path through both verticals.
- Demo script; deployment (target to be decided).

Acceptance:
- Full walkthrough from login to period review on both demo projects, with no errors in the console or server log.

## Stretch (in order)

Order changed on 2026-12-11 after the BOQ-centric review (see ADR 0004): money flow moves ahead, because cash is where contractors feel the most pain.

1. Measurement book and running bills: cumulative bills, claimed vs certified per line with reason, payment terms on contracts, receipts linked to bills, cash forecast shifted by payment terms.
2. Variations: original vs current contract values, variation lines (quantity, rate, new item), approval status, revised contract value.
   Pays back shortcuts 10, 11 and 12.
3. Approval engine (generic, replaces the simple Draft to Confirmed button and approves variations and bills).
4. Procurement and cost position: work orders linked to BOQ items, material orders linked to cost codes, GRN, vendor bills with three-way match and optional back-to-back check, excess resolution, budget / committed / actual / ETC / EAC.
5. Generic Excel import and export for every list, driven by entity metadata.
6. Quality gates, inspection requests and NCRs.
7. 3D CAD/GLB viewer with layer-to-location mapping.
8. Primavera XER import.
9. Custom roles and field-level visibility.
10. Snags and handover.

## Must-have before the first customer

Found in testing with real customer files; each must pass its acceptance checks before the first customer goes live.
The plan and checks live in `backlog-shortcuts.md`.

- Company item categories and stage lists, editable per vertical and frozen per project once stage progress exists (backlog B3, pays back shortcut 89).

## Later

Planned and written down, not started; other work comes first.

- Help module for internal testers: guides in `docs/guides/`, then in-app Help, then self-serve onboarding and problem reports (`help-module-plan.md`).

## Impact on work already built (Day 1 and Day 2)

The BOQ-centric changes keep the Day 1 and Day 2 data model.
Allocation (BOQ item at a location) stays the key that progress and money attach to, so no table is reshaped.

- **No change needed now:** tenancy, locations, BOQ tree, allocations, BOQ import column matching, allocation editor.
- **Additive later, with the feature that uses them:** payment terms on `contracts`, new tables for variations, bills, bill lines, cost codes, orders.
  No column is added before a feature reads it.
- **Behaviour that changes when variations land:** editing, re-importing, adding and deleting confirmed BOQ items (shortcuts 10, 11, 12).
  Until then the demo behaviour stays, and every change is in the audit log, so no information is lost.
- **Migration when variations land:** each existing item's quantity and rate become its original values; no variation lines are created for history.

## Inputs needed from the product owner

- Real building BOQ Excel, real road BOQ Excel.
- A schedule file (MS Project XML export or Excel).
- Road alignment (KML or GeoJSON), if available.
- Deployment target (local laptop or a cloud account).
- Sample Photon images or outputs, if available.
