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
