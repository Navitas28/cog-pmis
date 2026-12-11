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
