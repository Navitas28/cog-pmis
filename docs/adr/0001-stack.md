# ADR 0001 - Technology stack

Date: 2026-12-11. Status: accepted.

## Context

The team is one product owner and one AI developer.
The first working model is due in 5 days, but the code must grow into the full product.
Scale target: 100 projects, 10,000 users, web first.

## Decision

- TypeScript for frontend and backend, in one repo with npm workspaces.
- Backend: NestJS as a modular monolith. One module per domain area (projects, locations, boq, schedule, progress, observations, cashflow).
- Database: PostgreSQL with PostGIS (geometry, chainage on alignments) and `ltree` (location and BOQ trees). Drizzle ORM with SQL migrations.
- Background jobs: pg-boss, so no extra infrastructure beyond Postgres.
- Frontend: React with Vite, TanStack Query and Router, Tailwind CSS, AG Grid Community, MapLibre GL, ECharts.
- Tests: Vitest, Playwright.

## Consequences

- One language keeps the codebase easy to change for a two-person team.
- No microservices; module boundaries are enforced by folder structure and NestJS modules, so a module can be split out later if needed.
- Paid components (AG Grid Enterprise, a commercial Gantt) can be added later without changing the architecture.

## Addendum 2026-12-12 - BOQ tree grid on AG Grid Community (backlog F2)

The BOQ tree grid is built on AG Grid Community with tree rows of our own; no AG Grid Enterprise licence is bought.
`apps/web/src/features/boq/tree` holds it: a pure `treeView` decides which rows are on screen (collapse, and search that keeps the ancestors of a match), `useTreeRows` holds the expand and search state, and `BoqTreeGrid` draws chevrons and indent guides in the code column.
The grid gets only the rows on screen, with stable row ids and a fixed row height, so Community row virtualisation keeps 10,000 rows smooth to scroll, expand and collapse (`e2e/boq-tree.spec.ts` holds the timing budget).
Roll-ups stay with the API (parents are the sum of their children, computed in one linear pass); after an inline edit the screen rolls the branch up at once in exact decimals and the saved BOQ confirms it.
Why: Enterprise tree data would save little code, and Community virtualisation is enough for the sizes we expect, so a licence purchase is not justified now.
Enterprise stays an option for F1's Excel export or a grid editor; the tree module would then be swapped for its tree data without changing the API.
