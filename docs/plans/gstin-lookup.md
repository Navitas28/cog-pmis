# GSTIN lookup for parties: summary of changes

Decision record: [ADR 0035](../adr/0035-gstin-lookup-in-party-import.md). Shortcut 147 in [shortcuts.md](../shortcuts.md).

## What it does

- The party import (Excel) asks for **Name, Roles, GSTIN**. The GSTIN is optional.
- For each valid GSTIN the API calls RapidAPI "GST Insights API" and fills legal name, trade name, address, state and GST status. The import preview shows the result before saving.
- One party per GSTIN in a company, so the same vendor cannot be added twice.
- A wrong GSTIN shows a problem message in Company settings, Parties; admins can remove a party there.
- The vendor choice in the order stage hides vendors with a GST problem.

## Code changes

**Shared**
- `packages/shared/src/gstin.ts` (new): GSTIN format and check digit, state codes, problem messages.
- `packages/shared/src/entities/party.ts`: the tax id field is headed GSTIN; new fields for the details, hidden from the template.

**API**
- `apps/api/src/gst/` (new): the lookup client (`gst-lookup.client.ts`) and the answer mapping (`gst-details.ts`).
- `apps/api/src/env.ts`: reads the lookup settings.
- `apps/api/src/projects/party-import.adapter.ts`: looks up GSTINs during the import, fills the details, sets problems, refuses a GSTIN that already belongs to another party.
- `apps/api/src/projects/projects.service.ts` and `projects.controller.ts`: the parties list returns the new fields and the problem; new `DELETE /api/v1/parties/:id` for admins (refused for the own company and for parties in use).
- `apps/api/src/projects/projects.module.ts`, `apps/api/src/exports/entity-workbook.ts`: wiring, and the template shows three columns.

**Web**
- `apps/web/src/features/settings/PartiesPage.tsx`: new columns, Problem column, Remove button with confirmation.
- `apps/web/src/features/order/order-ui.tsx`: vendor choice hides parties with a problem.

**Tests and docs**
- New: `apps/api/test/party-gst.test.ts`, `apps/api/src/gst/*.test.ts`, `packages/shared/src/gstin.test.ts`. Existing import, export and role tests updated.
- ADR 0035, glossary and party text in `docs/domain-model.md`, shortcut 147.

## Database changes (two additive migrations)

- `0005_party_gst_details`: adds `legal_name`, `trade_name`, `address`, `state`, `gst_status` to `parties`, and a unique index `parties_tenant_gstin` on `(tenant_id, tax_id)` for values shaped like a GSTIN.
- `0006_party_gst_problem`: adds `gst_problem` to `parties`.
- Before deploying, check that no company already has two parties with the same GSTIN, or the index fails to build:
  ```sql
  select tenant_id, tax_id, count(*) from parties
  where tax_id ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'
  group by 1, 2 having count(*) > 1;
  ```

## Production setup

1. Set on the API service (secret in the host's dashboard, never in the repo):
   - `GST_LOOKUP_API_KEY` - the RapidAPI key (without it the import still works, details just stay blank)
   - `GST_LOOKUP_API_HOST` - only if it differs from `gst-insights-api.p.rapidapi.com`
2. In RapidAPI, subscribe the key's application to the API. The free plan allows only 100 lookups a month; use a paid plan (Pro, $5 for 5,000) and a separate key for production.
3. Deploy. The pre-deploy migration command applies both migrations.
4. Check: import one real GSTIN and see the details fill in; import a made-up one and see the problem message.
