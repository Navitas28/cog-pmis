# ADR 0021 - Metadata framework: entity definitions

Date: 2026-12-12.
Status: accepted.

## Context

Domain model 20 asks for one description of each bulk-editable entity to drive Excel import, Excel export, templates and the grid editor (shortcut 5).
Until now the BOQ and schedule importers each kept their own hand-written column lists and synonyms, the BOQ export kept a third list, and field sensitivity lived in a registry of its own (`SENSITIVE_FIELDS`, ADR 0019, shortcut 70).
Backlog F1 is split: F1a (this decision) defines the entities, moves the sensitivity tags onto them and builds every export and import template from them; F1b builds a generic import engine on the same definitions; later packages rebuild the BOQ and schedule importers and the grid editor on it.
Several people build on the shape of a definition at once, so changing it later is expensive.

## Decision

### An entity definition

`packages/shared/src/entities` holds one `EntityDefinition` per entity: BOQ item, allocation, activity, location node and party (`ENTITY_DEFINITIONS`, keyed by `boq_item`, `allocation`, `activity`, `location_node`, `party`).
It describes the entity as people see it in a sheet, and is shared by the API and the web app.

- **key, labelKey, title, fileName**: fixed internal key (also the audit entity type of an export), the label key of one row, the sheet title with `{label key}` placeholders, and the file name stem.
- **module**: the permission module (ADR 0019).
  View lists, export exports, create imports and downloads the template.
- **scope**: `project` or `tenant` (parties are shared by every project).
- **businessKey**: the fields that identify a row within its scope, so a re-import updates instead of duplicating.
  Several fields form a composite key and empty values are equal: an allocation is item code, location code, layer, chainage range and side.
  `businessKeyOf(def, row)` gives the matching key.
- **tree** (optional): depth and leaf fields and the field to indent, for entities in outline order (BOQ items, activities, locations).
- **search**: the fields a screen's free-text search matches, so an export can take the same search.
- **fields**, in column order.
  Each field has:
  - `key`: the property name in API records.
    A reference to another entity is by its business key, not its id (an allocation's `itemCode` and `locationCode`, a location's `parentCode`), so a sheet can be read without ids.
  - `label`: the column header with `{label key}` placeholders, filled through the label helper (`withLabels`), so terminology renames headers.
  - `type`: `text`, `integer`, `quantity` (exact decimal, 4 places), `money` (exact decimal, 2 places), `date` (YYYY-MM-DD), `boolean`, `enum` or `enum_list`.
    Numbers are decimal strings, never floats.
  - `unit` (currency, metre, day, percent or the row's own unit field), `required`, `allowed` values (a fixed list of keys, or a list from the project's vertical pack: node types or layers, so core definitions name no vertical words) and `validation` (minimum, positive, maximum, length, pattern).
  - `source`: `input` (people enter it; an import column), `computed` (worked out from other fields of the row) or `system` (maintained by the system: status, quantity done, a referenced item's name).
    Only input fields are imported.
  - `computed`: a formula as people read it, its inputs, and an exact computation on decimal strings (amount = quantity x rate; budget amount = budget quantity, or quantity, x budget rate).
    There are no free-form formulas.
  - `leafOnly` and `rollup`: on trees, only leaves carry the field (a parent item has no quantity or rate), or a parent's value is the sum of its children's.
  - `valueLabels`: labels of allowed values that have no label key of their own (cost curves, statuses); other values show the label of their key.
  - `sensitivity`: the field's sensitivity tag (ADR 0019).
  - `aliases`: other headers that name the column in files people already have, taken from the current importers' synonyms.
  - `help`: one line of template guidance; `exported` (default true) and `width` for Excel.
- **customFields**: the custom field hook.
  Where fields added by a vertical pack or the tenant are stored (location nodes: their `attrs` column), or null where the entity has no storage for them yet.
  `withCustomFields(def, fields)` adds them as input fields keyed `custom.<key>`, after the core fields and without sensitivity tags (only core fields hold money); it refuses an entity without storage.

`defineEntity` checks a definition when the module loads: business key, search, tree and formula inputs must name its own fields, computed fields need a formula and enums need allowed values.

### What the definitions drive

- **Row validation** (`rowSchema`, `validateRow`): a zod schema of the input fields the role sees, which turns cell values (typed text, Excel numbers and dates) into stored values and reports per-field messages with the column header ("Quantity is not a number", "Type must be one of Package, Stretch, ...").
  Excel numbers are rounded to the field's scale; typed text with more decimals is an error.
  Allowed values are accepted by key or by label.
  Without the role's tags given, no tagged field is read.
- **Column matching** (`matchColumns`): each field takes the first column whose header is its label or an alias, exact matches before prefixes, each column used once.
- **Field visibility**: the response records of BOQ items, allocations and activities in `SENSITIVE_FIELDS` take their tags from the definitions (`sensitivityOf`), so responses, exports, templates and later the grid editor follow one source.
  `SENSITIVE_FIELDS`, `seesField`, `redact` and `@Redact` keep their shape; records that are not entities yet (bills, summaries, curves, approval steps) stay listed by hand.
- **Exports** (`apps/api/src/exports`): `GET .../boq/export`, `.../allocations/export`, `.../activities/export`, `.../locations/export` and `GET /parties/export`.
  Rows come from the same service as the screen's list, filtered by the screen's filters (search on the definition's search fields, plus the entity's own: an item for allocations, critical only for activities, a node type for locations, a role for parties).
  Columns are the exported fields the role sees: a role without `cost` gets no budget columns at all, not empty ones.
  Trees keep outline order, indentation and bold parents, with leaf-only fields empty on parents.
  Allowed values show their labels.
  Every export is recorded in the audit trail (`export`, the entity key, the project, with file name, filters, row count and columns).
- **Import templates**: `GET .../boq/template` and the same for the other entities: the input fields the role sees as headers (required ones shaded), a guidance row under them (required or optional, what the cell holds, allowed values of the project's vertical, help), and drop-downs on enum columns.
  A template needs the create action, as the import does.
- **Permissions**: locations, schedule and projects (which covers parties) gain an export action; migration `0029_export_actions` grants it to the system roles that view them, as every system role already exported the BOQ.

### What stays

- The BOQ and schedule importers keep their own column lists until F1b and the packages after it rebuild them on the definitions.
- The BOQ export keeps exactly its columns, now from the BOQ item definition; the BOQ-specific export code (`boq-export.ts`) is gone.

## Consequences

- A new bulk-editable entity is a definition plus a row source; export, template, validation and field visibility come with it.
- Renaming a field key changes API records, exports and imports together, so field keys are as fixed as label keys.
- Definitions describe sheets, not tables: storage (ids, paths, tenant columns) stays in the services, and an import engine resolves business keys to ids.
- Response-only fields (original rate, value of linked work) sit in definitions with `exported: false`, so their tags live in one place.
- Exports run in the request and hold the whole file in memory (shortcut 74).
- Custom fields have a hook and storage only on location nodes; no configuration supplies them yet (shortcut 75).
- Parties have a list screen and an export but no way to add or edit them on screen (shortcut 76).

## Addendum: the import engine (F1b)

Date: 2026-12-12.

### Decision

`apps/api/src/imports` is one import engine for every entity with a definition (domain model 20.2).
It owns everything generic; each entity plugs in an import adapter that owns what only the entity knows.

- **Flow.** Upload (`POST /projects/:id/imports/:entity`, or `POST /imports/:entity` for tenant entities) stores the file in object storage under `{tenant}/{project}/imports/{batch}/source.xlsx` (`{tenant}/tenant/imports/...` for parties, ADR 0008) and creates an import batch.
  The answer finds the sheet and header row whose cells name the most fields, and suggests a mapping: the person's saved mapping for the entity where its headers are found, then labels and aliases (`matchColumns`).
  `GET /imports/batches/:id/analysis?sheet&headerRow` reads another sheet or header row.
  `POST .../dry-run` with sheet, header row and mapping saves the mapping for the person and entity, validates every row and plans it: create, update (only changed fields), skip (nothing changes) or error, with per-cell errors (field and column).
  `GET .../rows?action&offset&limit` pages the rows; `POST .../commit` saves; `POST .../revert` undoes; `GET /projects/:id/imports` and `GET /imports` are the logs; `GET .../file` downloads the file as uploaded.
- **Readers.** A file reader (`readers/reader.ts`) turns bytes into tables of cells, one per sheet, the header among the rows.
  Excel (`.xlsx`, `.xls`) ships now; an MS Project XML reader would give one table whose first row holds element names (WBS, Name, Start) as headers, matched by the definition's aliases.
  Readers are providers marked `@RegisterImportReader()`.
- **Validation.** Cells are validated with `validateRow` on the definition narrowed to the mapped fields the caller sees, so a role without a tag never reads a tagged column (the dry run warns that the column is ignored), and the batch's rows show a viewer only the fields their role sees.
  Required fields are required for new records only.
  Two rows with one business key, and a row whose key matches several records, are errors.
  The template's guidance row is skipped.
- **Permissions.** Routes are open to signed-in people and the service checks the entity's module: create to upload, check, confirm and revert; edit too for rows that change existing records (they become errors without it) and for reverting a batch that updated records; view to see the log.
  Only the uploader checks and confirms their batch.
- **Commit.** The commit plans the rows again against the records as they are now, inside one transaction holding an advisory lock per tenant, project and entity, so two files cannot both create the same key.
  Rows with errors are not imported.
  The batch is audited (`import`, `revert_import`, source `import`); its rows hold each record's action, values and before-values.
- **Large files.** Above `IMPORT_JOB_THRESHOLD` (1,000 data rows) the dry run and the commit run as jobs on the `imports` queue (ADR 0020), carrying only the batch and tenant ids.
  The job rebuilds the person's role from the batch's membership, acts only while the batch still waits for it (so a retried job does nothing twice), and on failure leaves the batch `failed` (dry run) or `validated` with the error (commit).
  Screens poll `GET /imports/batches/:id`.
  Files hold at most 20,000 data rows and 15 MB.
- **Revert.** Allowed for a committed batch only, refused with the reason when a record it updated was changed or deleted since (the values must equal what the batch wrote, so reverting an older batch under a newer one is refused), or when the adapter reports downstream use.
  Updated records are restored first, then created ones deleted.

### Writing an import adapter

An adapter is a provider of the entity's own module, marked `@RegisterImportAdapter()` and implementing `ImportAdapter` (`apps/api/src/imports/adapter.ts`).
The engine finds every marked provider at start (Nest's `DiscoveryService`), so there is no registry file to edit; two adapters for one entity stop the application.
Every method gets an `ImportScope`: the importing person's `ctx` (filter every query by `ctx.tenantId`, and by `project.id` for project entities), the batch id, the project, the vertical pack, the label helper and the definition.

- `entity`: the definition key.
- `definition?(scope)`: the definition to read the file with, for example with custom fields added; it must keep the shared definition's key, scope, module and business key.
- `load(scope, db)`: every record in scope as `{ id, values }`, values keyed by field key in the form `validateRow` produces (decimal strings, enum keys, arrays for enum lists, references by business key such as `parentCode`).
  The engine matches by `businessKeyOf`, compares values to decide update or skip, keeps before-values from them, and checks them before a revert.
- `fill?(scope, db)`: a function that fills a row's blank values a new record takes from elsewhere (an allocation's chainage range and side come from its location), applied to every validated row before matching.
  A key field that a create fills in must be filled the same way in the file, or a re-import of the same file would not match the record it created.
- `check?(scope, rows, existing, db)`: rules across rows and records; push `{ field, column: null, message }` onto `row.issues` (the engine fills the column from the mapping and turns the row into an error).
  Rows that fail are not imported, so repeat the checks until no new row fails when one row depends on another.
  `row.row` has every mapped value, `row.values` what the row writes, `row.existing` the record's values.
- `apply(scope, tx, rows)`: write the create and update rows inside the commit's transaction, in the order the entity needs, writing only the fields in `row.values`, and set `row.recordId` on created rows.
  Throwing rolls the batch back.
- `usage(scope, tx, { created, updated })`: a sentence for people naming the record and its use ("Location B1-F2 has BOQ quantities assigned.") or null.
  Include records added under a created one after the import.
- `revert(scope, tx, { created, updated })`: delete `created`, restore each of `updated` to `before` (only those fields).

For the packages that follow:

- **BOQ items**: business key `code`; `check` derives the parent from the code (or a parent code), refuses quantity and rate on parents and changes to a confirmed BOQ (or turns them into a draft variation, as the old importer does); `apply` keeps the BOQ revision record; `usage` refuses items with allocations, progress, measurements or variation lines.
- **Allocations** (done, `apps/api/src/boq/allocation-import.adapter.ts`): composite business key (item code, location code, layer, chainage range, side); `fill` takes a blank range and side from the location, as assigning on screen does; `check` applies the rules shared with the screen (`allocation-rules.ts`): leaf items that are not cancelled, a range inside the location's, no quantity below the work done, and never more placed than the item's quantity (decreases count first, then additions in sheet order); `usage` refuses allocations with progress, measurements, bill lines, a baseline, period targets or review, activity links, observations, comments or tasks, and a restored quantity below the work done or above what is left of the item.
- **Activities**: business key `wbs`; an MS Project XML reader plus aliases cover the schedule file; `apply` writes dependencies after every activity exists and recalculates the schedule; `usage` refuses activities in a baseline or with progress.

### Consequences

- A new importable entity is an adapter; upload, mapping, validation, dry run, jobs, log and revert come with it.
- Sensitivity, permissions and tenant isolation are enforced once, in the engine.
- The old BOQ and schedule importers stay until their adapters replace them (shortcut 5).
- Unconfirmed batches and their files are kept, a checked batch is confirmed only from its wizard, and the audit trail records batches rather than each record (shortcut 77).
