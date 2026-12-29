# Cognecto PMIS

Multi-vertical project management information system for contractors building physical infrastructure.
First verticals: buildings and roads.
Team: the product owner (human) and Claude (architect and developer).

## Read first

- `docs/domain-model.md` - the source of truth for concepts, terms and rules. New terms go into its glossary before they go into code.
- `docs/roadmap.md` - what we are building now, in order, with acceptance checks.
- `docs/shortcuts.md` - deliberate shortcuts taken for the first model. Add one whenever you take a shortcut.
- `docs/backlog-shortcuts.md` - the ordered plan for paying the shortcuts back.
- `docs/adr/` - architecture decisions. Add a new ADR for any decision that is expensive to reverse.
- `docs/flow-demo.html` - the customer-facing end-to-end flow (open in a browser).
- `docs/demo-script.md` - the walkthrough for customer demos on the seeded data.

## Stack

- TypeScript everywhere, npm workspaces.
- `apps/api` - NestJS modular monolith, Drizzle ORM, PostgreSQL 16 with PostGIS and `ltree`. Background jobs on pg-boss, worked inside the API process (`JobsService`, ADR 0020), one-time code SMS included, with the code sealed in the payload (`JOBS_ENCRYPTION_KEY`). Email through the `EmailSender` port (SMTP or a logging development adapter).
- `apps/web` - React, Vite, TanStack Query and Router, Tailwind, shadcn/ui style components, AG Grid Community, MapLibre, ECharts.
- `packages/shared` - types, zod schemas and terminology keys shared by API and web.
- Tests: Vitest (unit and API), Playwright (end to end).

## Commands

Run from the repo root.

- `docker compose up -d` - start the local Postgres (PostGIS) on port 5440, the CAD converter (ADR 0037, drawings are prepared by it) on port 9096, the PDF converter (ADR 0048, reads PDF BOQs when `PDF_CONVERTER_URL=http://localhost:9097` is set) on port 9097, the local S3-compatible storage (SeaweedFS) on port 9010 and Mailpit, which catches all email (SMTP on 1035, inbox at http://localhost:8035). Tests use all three; the app uses this storage unless `S3_*` variables are set (ADR 0008), and `npm run dev` sends email to Mailpit (ADR 0020).
- App database: Supabase, from `DATABASE_URL` in the repo-root `.env` (never committed). Without `.env` the app uses the local database; a git worktree reads only its own `.env`, never that of the checkout it sits in. Tests always use the local `pmis_test` database (`TEST_DATABASE_NAME=pmis_test_<x>` gives a parallel checkout its own).
  Remote databases are reached over verified TLS: Supabase against the pinned CA in `apps/api/certs`, any other host against `DATABASE_CA_CERT` (a PEM file path) or the system trust store.
  On Supabase, `DATABASE_URL` is the transaction pooler (port 6543) and `DIRECT_DATABASE_URL` the direct connection (or the session pooler, port 5432), used by pg-boss and `db:migrate` (ADR 0024). Pool sizes: `DATABASE_POOL_MAX`, `JOBS_POOL_MAX`. Never use named prepared statements.
- `npm install` - install all workspaces.
- `npm run db:migrate` - apply migrations and install or upgrade the pg-boss `pgboss` schema (the running API never changes it), on `DIRECT_DATABASE_URL` when set.
  All migrations before 15 December 2026 were squashed into `0000_baseline.sql` (a schema dump, so its hand-written triggers are kept); a database migrated before then must be reset with `npm run db:reset`.
- `npm run db:seed` - load demo data (one building project, one road project).
- `npm run tenant:create -- --code <code> --name "<company>" --admin-name "<name>" --admin-email <email> --admin-phone <phone>` - onboard a new customer company with its first admin (no sign-up screen yet). `ADMIN_PASSWORD` in the environment also gives the admin email and password sign-in.
  `--test` marks a test company, for testers: every user in it sees the Help module (ADR 0028). Only the command line sets the mark, never the API.
- `npm run tenant:delete -- --code <code>` - delete a company and everything it owns: every row with its `tenant_id`, its people (`identities`), their sign-in records, its pg-boss jobs and its files under `{tenantId}/` in storage.
  Shows what the company holds and asks for the code to be typed again; `--yes` skips the question. Cannot be undone.
- `npm run user:create -- --company <code> --role <role key> --name "<name>" --email <email> --phone <phone> [--project <project code>]...` - add a person to a company with the rules of Company settings, Users.
  `ADMIN_PASSWORD` gives a password only with `--role admin`.
- `make` - lists the Makefile shortcuts: the commands above (`make up`, `make migrate`, `make check` ...), `make company`, `make test-company` and `make delete-company`, `make admin`, `make pm`, `make site-engineer` (or `make supervisor`) and `make user ROLE=<key>` for people, and `make tester-setup CODE=<code>` for a test company with a dummy admin, project manager and site engineer.
  Like the npm scripts they run against the repo-root `.env` database when it exists, else the local one.
- Tester guides: the API reads `docs/guides/` at startup (`GUIDES_DIR` points elsewhere) and refuses to start on an invalid guide, naming the file and the problem (ADR 0029).
- Cortex Analyst (`docs/assistant.md`, ADR 0044): the read-only assistant in `apps/api/src/assistant`, answering free questions only with `GEMINI_API_KEY`.
  It reads through the GET endpoints as the person asking and writes only its own conversations, kept 90 days (ADR 0045); a new screen needs an operation in `packs/pmis/operations.ts`, and its words in `dictionary.ts` to be answered without a model.
- `npm run media:backfill -w @pmis/api` - move files stored before object storage into the bucket, with thumbnails.
- `npm run dev` - start API (port 3101) and web (port 5180).
- `npm test` - unit and API tests.
- `npm run e2e` - Playwright end-to-end tests on their own stack: a fresh `pmis_e2e` database and the `pmis-files-e2e` bucket on the local Docker services, an API on port 3111 and a web server on 5190.
  Needs only `docker compose up -d`; runs beside `npm run dev` and never touches Supabase or the shared bucket.
  Set `E2E_BASE_URL` to run against a stack that is already running instead.
  For a parallel checkout set `E2E_API_PORT`, `E2E_WEB_PORT`, `E2E_DATABASE` (ends in `_e2e`) and `E2E_BUCKET` (ends in `-e2e`).
- `npm run videos:render -- <number>` - record and put together a customer help video of `docs/guides/videos.json` (`-- 3.3`, or its walkthrough step `-- 05`) into the gitignored `out/videos/<number>-<slug>/`, on its own end-to-end stack; needs `GOOGLE_TTS_API_KEY` and ffmpeg (ADR 0031, `docs/generate-video.md`).
  `--preview` makes a quick 720p draft for checking a script, never written into the manifest.
- `npm run videos:publish -- <number>...` or `-- --next <n>` - upload rendered help videos to the Cognecto YouTube channel, always private, with captions, thumbnail, playlist and description links.
  It is resumable, and stops with exit code 75 when the day's quota (about 4 videos) is used up; `--from-release` takes the videos from the draft releases of `.github/workflows/help-videos-render.yml`.
  Needs `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` and `YOUTUBE_REFRESH_TOKEN`; `npm run videos:youtube-login` signs in to the channel once and writes the refresh token to the repo-root `.env`.
  `npm run videos:end-screens` writes `out/videos/end-screens.md`, the end screens to set by hand in YouTube Studio.
- `npm run check` - lint, typecheck and tests. Must pass before any commit.
- The hosted development environment runs on Railway (ADR 0030): four services (the app, the schedule, CAD and PDF converters) declared in `.railway/railway.ts` (`npm install --prefix .railway`, then `railway config plan` and `railway config apply`), secrets only in the Railway dashboard.
  It shares the Supabase database and the bucket with local development, so a local `db:migrate`, `db:seed` or `db:reset` changes it too; run the local API with `JOBS_WORKERS=false` to leave its jobs alone.
  Deploy runbook and variables: `docs/plans/docker-deployment.md`, sections 8 and 13.
  There, scripts run compiled from the image through `railway ssh` (`node apps/api/dist/src/db/create-tenant.js ...`).

## Rules

- Every table that holds tenant data has `tenant_id`, and every query filters by it. No exceptions.
- Code, database, API and events use fixed internal keys (`site`, `customer`, `sub_item`). Users see labels resolved from `labels` config. Never hardcode a user-facing domain word in UI code; use the label helper.
- Never hardcode vertical words ("tower", "floor", "chainage") in core logic. They come from vertical pack config.
- Progress values are never overwritten. Every change is a new progress entry with a source (`manual`, `import`, `ai_accepted`, `measurement`).
- AI observations never change progress on their own; a user accepts or rejects them.
- External systems talk only through the public API under `/api/v1`. Adapters hold no business rules.
- Money is stored as integer minor units (paise) or `numeric`, never floating point. Quantities use `numeric`.
- No em dash characters in any text. Use a plain dash.
- Do not add Co-Authored-By trailers to commits. Commit only when the product owner asks.
