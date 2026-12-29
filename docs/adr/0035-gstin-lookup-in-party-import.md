# ADR 0035 - GSTIN lookup in the party import

Date: 2026-12-18.
Status: accepted.

## Context

Parties (vendors, subcontractors, customers) are added by Excel import, matched by name (ADR 0021).
Two people can add the same vendor under two spellings, and nothing ties a vendor to its tax registration.
A vendor's GST registration says its legal name, trade name, principal address, state and whether it is still active.
Later work needs the state (place of supply, shortcut 136).

## Decision

- **Fields.** A party gains `legal_name`, `trade_name`, `address`, `state` and `gst_status`, all optional text, and import fields of the same names.
  `tax_id` stays the column of the GSTIN and is headed "GSTIN" everywhere people see it ("Tax id" still matches an old file's header).
  A GSTIN is stored upper case without spaces.
  Only a GSTIN belongs there.
  A PAN or any other value is kept as typed, never looked up, and shown with the problem "This is not a GSTIN".
  That problem is computed when the list is read, and is a warning on its row in the import.
- **One party per GSTIN.** A unique index `parties_tenant_gstin` on `(tenant_id, tax_id)` applies to values with the shape of a GSTIN only (`GSTIN_SHAPE` in `@pmis/shared`).
  The import's check step refuses a row whose GSTIN belongs to another party or to an earlier row, naming the owner, so the sheet is fixed before anything is written.
  A revert that would put back a GSTIN another party holds now is refused with a message, not left to the index.
- **The GSTIN is never required.** Rows without one import as before.
- **Lookup in the import's prepare step.** For each distinct valid GSTIN in the file, `GstLookupClient` asks the provider once and fills the fields the sheet leaves blank.
  What the sheet gives is kept.
  The step runs in the dry run, and the import preview shows the filled values in their own columns before anyone commits.
  It runs again in the commit.
  The client keeps answers for an hour per process, and so keeps "no such registration", so the provider is asked once.
  The check looks up at most 200 GSTINs per file; the rest are fetched in the background after the commit (see "Background fetch" below).
- **A changed GSTIN starts clean.** When a party's GSTIN in the file differs from the saved one, the saved details and problem are emptied first, so they cannot outlive their number.
  What the sheet repeats of the old details (an export of the parties, one GSTIN edited, then imported again) is emptied too: a detail the sheet gives wins only when it differs from the saved one.
  The lookup then fills them again if it can.
- **The commit saves what the check showed.** The check step keeps its lookups with the batch (`import_batches.lookups`).
  The commit reads them and never asks the provider inside its transaction.
  A GSTIN the check did not settle (past the 200 per file, a used-up plan, a timeout) imports without details, marked pending, with a warning on its row.
  A check run again looks everything up again, so a lookup that failed can be retried.
- **Background fetch (issue 19, 22 December 2026).** The whole file is accepted.
  A party whose GSTIN is valid and that the check did not settle (no answer, a used-up plan, a timeout; "no such registration" is an answer) gets `gst_lookup_state = 'pending'` and `gst_lookup_gstin` in the commit.
  This is decided on whether the GSTIN was checked, not on whether details are blank: a row that gives a legal name is queued too, and the job fills only what is blank.
  The commit queues one pg-boss job (`parties.gst_fetch`, ADR 0020) in its own transaction, and still never calls the provider.
  The preview says how many GSTINs will be fetched after the import, counting only rows that are saved: a row that changes nothing is skipped, so it is not counted.
  The warning on a row follows the same decision: it promises a fetch only when this import queues one.
  A party the check settled is marked `done` at once, so the Parties list shows Pending, Done or Failed for every party that has a GSTIN.
  An import that finds a party already waiting for the same GSTIN leaves it with the import that queued it, which is the one told when it is done.
  - **The job** (`PartyGstFetch`) takes 20 pending parties of one company at a time with a lease (`FOR UPDATE SKIP LOCKED`, five minutes).
    It looks them up four at a time outside any transaction, and carries on until none is left.
    After eight minutes it queues itself again.
    Nothing is kept in memory: the work list is the `pending` state and the cooldown is a database row, so a restart loses nothing.
    A sweep, queued at every start and every six hours, goes through the companies one by one.
    It finds pending parties and finished imports whose person was not told, also when a job was lost.
    The Parties list looks again while a party is pending, every 5 seconds at first and then less often (up to 2 minutes), counted from when a party last became pending, so an open page does not ask for weeks.
  - **Writes.** The answer is written only where the party still holds the GSTIN it was looked up for and still waits.
    Details are filled only where blank, per field, and what was written is kept in `parties.gst_filled`.
    The job writes the details and also `gst_problem` (no registration, or a registration that is not active).
    A party whose GSTIN changed meanwhile was queued again, or cleared, by the import that changed it.
    That import also empties the old number's details in the same write, so details the job saved a moment before the commit cannot stay.
    The job lets go of such a party and takes it again for the new number.
    A party that waits for a GSTIN it no longer holds is cleared, never left pending.
    A tax id that differs only in case or spacing is the same number, and keeps its details.
  - **Quota.** The reason a lookup gave nothing is a typed `GstLookupError.reason`: `about_gstin`, `quota`, `refused_key` or `other`.
    Code decides on it, never on the message.
    A used-up plan (HTTP 429, or `success: false` with a quota message) stops the check from asking more, and stops the job.
    The rest stay pending and a six-hour cooldown starts.
    A refused key (`refused_key`) starts the same cooldown.
    The cooldown is the single row of `gst_fetch_cooldown` (the provider's plan is the API's, not a company's), so it holds across restarts and instances.
    Whoever claims it with a conditional update also queues, in the same transaction, one pg-boss job with `startAfter` at its end, so many instances queue one job.
    The cooldown is also what keeps the six-hourly and start-up sweeps from calling the provider.
    If the delayed job is lost, the next sweep after the cooldown takes the work.
    If the plan is still used up when it runs, the first refused call starts the next cooldown.
    The free plan allows 100 lookups a month, so a large file can take until the plan renews; no upgrade is needed for it to work.
    A try that said nothing about the GSTIN (a timeout, a refused key) is counted, and after three the party is `failed`.
  - **Notification.** When none of an import's parties is pending any more, the person who imported gets one in-app notification.
    It is `gst_lookup_done`, emailed by the company's and the person's email settings, default on.
    It names the first 10 GSTINs that failed and the first 10 that are unknown or not active; for more it says how many and sends the person to the Parties list, which shows every state and problem.
    The batch claims it (`import_batches.gst_notified_at`) in the transaction that writes it, so it is sent once.
  - **Revert.** A revert reads the parties of its own import with the job's values taken out (`gst_filled`: a field still as the job wrote it reads as the blank the import left).
    The job's work never blocks it, while a value a person changed since still does.
    The commit keeps the lookup state each party had before it changed that state (`import_batches.gst_lookup_before`), and the revert puts it back.
    So a party that gets its old GSTIN back is pending, done or failed as it was, or has no state, and never shows the new number's "done".
    A party that is pending again gets a new job in the revert's transaction.
    The revert also clears what a job filled for this import or for the GSTIN it takes away.
    It locks the parties first, so the job cannot save the new number's details while it runs.
    A party that an earlier import's job filled, or still waits for, keeps its details and its state when a later import that did not change them is reverted.
  - **Pickers.** A pending or failed vendor can be picked in the order stage, labelled "GST not checked yet".
    The accepted risk is an order to a vendor whose registration turns out to be cancelled.
  - **Not done.** A party that is skipped (nothing in the sheet changed) is not queued, so a party saved earlier without details is not fetched by a re-import; refreshing old parties stays shortcut 147.
- **The problem is never read from a file.** `gst_problem` is written only by the lookup, in the import's prepare step or in the background job, and a column of that name in a file is dropped.
- **Failures are warnings, never errors.** A value that is not a GSTIN, a GSTIN that fails its check digit (`isValidGstin` in `@pmis/shared`, no call made), a failed or empty lookup, a lookup that is not set up and a registration that is not active are warnings on their row.
  The row imports with what the sheet gave.
- **Problems stay on the party.** `parties.gst_problem` holds only what the provider says about the GSTIN: no registration found, or a registration that is not active.
  It is set by the lookup and cleared when a later lookup passes or the GSTIN changes.
  A lookup that fails for another reason (no key, a refused key, a used-up plan, a timeout, a wrong host) leaves it as it was.
  The problems the number alone shows (not a GSTIN, a wrong check digit) are never stored.
  The list works them out, so parties saved before the lookup show them too.
  The Parties list shows the problem beside the GST status.
- **Three columns to fill.** The import template and the mapping step ask for Name, Roles and GSTIN only.
  Legal name, trade name, address, state and GST status are `importHidden` and `lookedUp` fields that the lookup fills.
  A file that has those columns anyway is still read, and what it gives wins over the lookup.
  The Excel export still lists every column.
- **Pickers show clean vendors.** The vendor and subcontractor choice in the order stage (requests, proposals, orders) leaves out parties with a GST problem.
  A vendor with no GSTIN is not a problem, and the vendor a saved record already has stays in its own form.
  This is the screen only.
  The API does not refuse an order for such a vendor, and Company settings, Parties lists everyone.
- **Removing a party.** `DELETE /api/v1/parties/:id` needs the `settings` edit action (admins by default).
  It removes a party only when nothing points at it.
  The same catalogue check (`partyUses`) also stops an import's revert from deleting a created party that something now uses.
  The company's own party, and any party named by a contract, project, order or person, are refused with the places that use it, in the company's own labels.
  Every foreign key to `parties` is checked from the database catalogue within the company, so a table added later is covered.
  The removal is audited (`delete_party`), and the Parties list offers it with a confirmation.
- **Provider behind one class.** `apps/api/src/gst/gst-lookup.client.ts` is the only code that knows the provider: RapidAPI "GST Insights API".
  The call is `GET https://{host}/getGSTDetailsUsingGST/{gstin}` with `x-rapidapi-key` and `x-rapidapi-host`, answering `{ success, data, message, generatedTimeStamps }`.
  `mapGstDetails` reads the answer as it was checked on 18 December 2026.
  `data` is a list of one registration with `legalName`, `tradeName`, `status` and `principalAddress.address`, where the state's name is in `stateCode`.
  The state comes from the GSTIN's state code when the answer gives none, and an answer with no name is refused, never stored.
  A GSTIN the provider does not know answers HTTP 200 with `success: false` and a `message` of "Invalid GST number! or No GST Details found", and only that answer counts as a fact about the GSTIN.
  Any other `success: false` (a quota, an outage) is shown as a failed lookup, never cached and never kept against a party.
  A 400 or 404 is a wrong path or host and is never kept against a party.
  The free plan allows 100 calls a month, and an answer takes 2 to 3 seconds.
  Another provider is a change to these two files.
- **Configuration.** `GST_LOOKUP_API_KEY` (secret, optional), `GST_LOOKUP_API_HOST` and `GST_LOOKUP_TIMEOUT_MS` (`gstLookupConfig`).
  Without the key the import still works and says the details were not filled.
  Only the GSTIN, which is public, goes to the provider.

## Consequences

- Duplicate vendors by GSTIN are impossible in the database, and duplicates by name stay possible when no GSTIN is given.
- Each lookup is a paid call on the provider's plan (the free plan allows 100 a month), and a re-import looks the GSTINs up again and refreshes the details.
- The provider is a marketplace listing with no stated data source or uptime promise.
  Before relying on it for payments, compare a sample of real GSTINs against another provider (shortcut 147).
- The provider's answer for a GSTIN also lists every additional place of business (589 for a large company), and only the principal address is kept.
