# Shortcuts

Deliberate shortcuts taken to reach the first working model fast.
Each entry says what we did, what the proper solution is, and where the code lives.
Remove an entry when it is paid back.

| # | Shortcut | Proper solution | Where |
|---|---|---|---|
| 1 | Login is email and password with a signed cookie session; no OTP, no SSO. | Phone OTP via SMS provider; optional Google/Microsoft SSO. | `apps/api/src/auth` |
| 2 | Three fixed roles (admin, project manager, site engineer) checked in code. | Configurable roles with module actions and field visibility (domain model section 5). | `apps/api/src/auth` |
| 3 | Uploaded files stored on local disk behind a storage interface. | S3-compatible object storage. | `apps/api/src/storage` |
| 4 | BOQ Draft to Confirmed is a direct status change. | Generic approval engine (domain model section 17). | `apps/api/src/boq` |
| 5 | Excel import exists for BOQ and schedule only, with hand-written column definitions. | Metadata-driven import and export for every entity (domain model section 20). | `apps/api/src/imports` |
| 6 | BOQ hierarchy in the grid is shown by indentation (AG Grid Community has no tree data). | AG Grid Enterprise tree data, or a custom tree grid. | `apps/web/src/features/boq` |
| 7 | Playwright end-to-end tests run against the app database (Supabase) and create test projects; `npm run e2e` deletes them afterwards (codes E2E-, E2R-, E2T-). | Dedicated end-to-end database started per run. | `e2e/`, `playwright.config.ts` |
| 8 | Re-importing a BOQ with different item codes adds a second set of items (the preview warns about it). | Explicit "replace BOQ" import mode with a revision record. | `apps/api/src/boq/boq.service.ts` |
| 9 | TLS to Supabase is encrypted but the server certificate is not verified (`rejectUnauthorized: false`). | Pin the Supabase CA certificate and verify it. | `apps/api/src/db/client.ts` |
| 10 | Editing quantity or rate of a confirmed BOQ item overwrites the value and sets status `change_requested`; BOQ re-import also overwrites confirmed items. The original contract value survives only in the audit log. | Confirmed contract values are fixed; changes come through variations, and current quantity is original plus approved variation lines (domain model 10.2, 10.7). Migration: existing confirmed values become the original values. | `apps/api/src/boq/boq.service.ts` (`update`, `commit`) |
| 11 | Only draft BOQ items can be deleted, but there is no way to cancel a confirmed item, and confirmed items can be set back to draft (then deleted). | Confirmed items are cancelled through a variation and never return to draft without approval (domain model 10.2, 10.7, principle 7). | `apps/api/src/boq/boq.service.ts` (`remove`, `setStatus`) |
| 12 | Items added after the BOQ is confirmed are plain draft items, not non-tendered items on a variation. | New items after confirmation are created through a variation and flagged non-tendered (domain model 10.7). | `apps/api/src/boq/boq.service.ts` (`create`) |
| 13 | Contracts carry only `retention_percent`; no payment terms. Cash records are project-level amounts with no link to a bill. | Payment terms on contracts, copied to bills; receipts and payments link to bills so the forecast follows terms (domain model 10.1, 13.1). | `apps/api/src/db/schema.ts` (`contracts`, `cash_transactions`), `apps/api/src/db/seed/history.ts` |
| 14 | Cost loading is linear over calendar days; an allocation linked to several activities is split evenly. | Configurable curves per activity or item category (front- or back-loaded) and a weight per link. | `apps/api/src/schedule/cost-loading.ts`, `apps/api/src/schedule/baseline.ts` |
| 15 | Dependencies are imported and shown, but there is no schedule calculation: no slack, projected finish or delay, and activity actual dates are not set from progress. | Forward and backward pass over dependencies with actuals, projected dates and delay per activity (domain model 11). | `apps/api/src/schedule/schedule.service.ts` |
| 16 | Text dates in Excel schedules are read day-first (21-10-2026). | A date format setting per tenant, with the import preview showing how dates were read. | `apps/api/src/schedule/schedule-file.ts` (`parseDate`) |
| 17 | A chainage range can only be added, not removed. A correction is a negative quantity with a reason, which lowers the quantity but leaves the range counted as covered. | Range corrections that remove coverage over a range, with a reason. | `apps/api/src/progress/progress.service.ts` (`rangeEntries`) |
| 18 | Photos are stored as uploaded: no EXIF time or location is read, no thumbnails, and files stay on disk when a project is deleted. | Read EXIF time and location, generate thumbnails, and clean up files with their records. | `apps/api/src/progress/progress.service.ts` (`addPhotos`), `apps/api/src/storage` |
