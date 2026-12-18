# ADR 0035 - GSTIN lookup in the party import

Date: 2026-12-18.
Status: accepted.

## Context

Parties (vendors, subcontractors, customers) are added by Excel import, matched by name (ADR 0021).
Two people can add the same vendor under two spellings, and nothing ties a vendor to its tax registration.
A vendor's GST registration says its legal name, trade name, principal address, state and whether it is still active, and later work needs the state (place of supply, shortcut 136).

## Decision

- **Fields.** A party gains `legal_name`, `trade_name`, `address`, `state` and `gst_status`, all optional text, and import fields of the same names.
  `tax_id` stays the column of the GSTIN and is headed "GSTIN" everywhere people see it ("Tax id" still matches an old file's header); a GSTIN is stored upper case without spaces.
  Only a GSTIN belongs there: a PAN or any other value is kept as typed, never looked up, and shown with the problem "This is not a GSTIN" (computed when the list is read, and a warning on its row in the import).
- **One party per GSTIN.** A unique index `parties_tenant_gstin` on `(tenant_id, tax_id)` applies to values with the shape of a GSTIN only.
  The import's check step refuses a row whose GSTIN belongs to another party or to an earlier row, naming the owner, so the sheet is fixed before anything is written.
- **The GSTIN is never required.** Rows without one import as before.
- **Lookup in the import's prepare step.** For each distinct valid GSTIN in the file, `GstLookupClient` asks the provider once and fills the fields the sheet leaves blank; what the sheet gives is kept.
  The step runs in the dry run, so people see the filled values before they commit, and again in the commit; the client keeps answers for an hour per process so the provider is asked once.
  At most 200 GSTINs are looked up per file; the rest keep what the sheet gives and say so.
- **Failures are warnings, never errors.** A GSTIN that fails its check digit (`isValidGstin` in `@pmis/shared`, no call made), a failed or empty lookup, a lookup that is not set up, and a registration that is not active are warnings on the row; the row imports with what the sheet gave.
- **Problems stay on the party.** `parties.gst_problem` holds what the provider says is wrong with the GSTIN (no registration found, cancelled or suspended) and is cleared when a later import passes; a failed check digit is worked out from the number when the list is read, so parties saved before the lookup show it too.
  A refused key, a used-up plan or a lookup that did not answer say nothing about the GSTIN and are never stored; they stay import warnings.
  The Parties list shows the problem beside the GST status.
- **Three columns to fill.** The import template and the mapping step ask for Name, Roles and GSTIN only; legal name, trade name, address, state and GST status are `importHidden` fields the lookup fills.
  A file that has those columns anyway is still read, and what it gives wins over the lookup. The Excel export still lists every column.
- **Pickers show clean vendors.** The vendor and subcontractor choice in the order stage (requests, proposals, orders) leaves out parties with a GST problem; a vendor with no GSTIN is not a problem.
  This is the screen only: the API does not refuse an order for such a vendor, and Company settings, Parties lists everyone.
- **Removing a party.** `DELETE /api/v1/parties/:id` needs the `settings` edit action (admins by default) and removes a party only when nothing points at it: the company's own party and any party named by a contract, project, order or person are refused with the places that use it.
  Every foreign key to `parties` is checked from the database catalogue, so a table added later is covered. The removal is audited (`delete_party`). The Parties list offers it with a confirmation.
- **Provider behind one class.** `apps/api/src/gst/gst-lookup.client.ts` is the only code that knows the provider: RapidAPI "GST Insights API", `GET https://{host}/getGSTDetailsUsingGST/{gstin}` with `x-rapidapi-key` and `x-rapidapi-host`, answering `{ success, data, message, generatedTimeStamp }`.
  `mapGstDetails` reads the answer as it was checked on 18 December 2026: `data` is a list of one registration with `legalName`, `tradeName`, `status` and `principalAddress.address` (the state's name is in `stateCode`); the state comes from the GSTIN's state code when the answer gives none, and an answer with no name is refused, never stored.
  A GSTIN the provider does not know answers HTTP 200 with `success: false` and a `message`; the free plan allows 100 calls a month and the answer takes 2 to 3 seconds.
  Another provider is a change to these two files.
- **Configuration.** `GST_LOOKUP_API_KEY` (secret, optional), `GST_LOOKUP_API_HOST` and `GST_LOOKUP_TIMEOUT_MS` (`gstLookupConfig`).
  Without the key the import still works and says the details were not filled.
  Only the GSTIN, which is public, goes to the provider.

## Consequences

- Duplicate vendors by GSTIN are impossible in the database; duplicates by name stay possible when no GSTIN is given.
- Each lookup is a paid call on the provider's plan (the free plan allows 100 a month); a re-import looks the GSTINs up again and refreshes the details.
- The provider is a marketplace listing with no stated data source or uptime promise; before relying on it for payments, compare a sample of real GSTINs against another provider (shortcut 147).
- The provider's answer for a GSTIN also lists every additional place of business (589 for a large company); only the principal address is kept.
