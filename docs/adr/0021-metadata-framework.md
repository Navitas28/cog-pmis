# ADR 0021 - Metadata framework: entity definitions

Date: 2026-12-12.
Status: accepted.

## Context

Domain model 20 asks for one description of each bulk-editable entity to drive Excel import, Excel export, templates and the grid editor (shortcut 5, paid back for import, export and templates; the grid editor is shortcut 87).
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
  - `unit` (currency, metre, day, percent or the row's own unit field), `required`, `allowed` values (a fixed list of keys, or a list from the project's vertical pack: node types, layers or item categories, so core definitions name no vertical words) and `validation` (minimum, positive, maximum, length, pattern).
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
  Excel (`.xlsx`, `.xls`) serves every entity; MS Project XML serves activities (see the F1c addendum).
  Readers are providers marked `@RegisterImportReader()`.
- **Validation.** Cells are validated with `validateRow` on the definition narrowed to the mapped fields the caller sees, so a role without a tag never reads a tagged column (the dry run warns that the column is ignored), and the batch's rows show a viewer only the fields their role sees.
  Required fields are required for new records only.
  An issue is an error (the row is not imported) or a warning (what the import made of the row: a code read as 1.10, a total row left out, a change that goes to a variation).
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
- **Mapping step.** The sample rows leave out the cells of columns whose header names a field the role does not see, of any source (an amount column too).
  Fields may carry a `group` heading (quantities per location); the wizard shows those only when matched or added.
  A saved mapping is not applied to a header that is exactly another field's label, and a column headed with its field's own label is not saved: it matches anyway.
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
- `read?(scope, { table, headerRow, mapping, existing })`: the records of the sheet as `{ rowNumber, cells, issues?, ignored? }`, for files whose rows are not one record each (codes split over columns, descriptions continued below, totals between items).
  Cells are keyed by field key and may fill fields no column is mapped to; fields the role does not see are dropped.
  An `ignored` row (a total, a note) is kept as a skipped row with the reason as a warning and never reaches `check` or `apply`.
  Defaults to one record per data row from the mapped columns.
- `check?(scope, rows, existing, db)`: rules across rows and records; push `{ field, column: null, message }` onto `row.issues` (the engine fills the column from the mapping and turns the row into an error; with `level: "warning"` it stays a note).
  A check may also take fields out of what a row writes, or turn a row into a skip with a warning saying why.
  Rows that fail are not imported, so repeat the checks until no new row fails when one row depends on another.
  `row.row` has every mapped value, `row.values` what the row writes, `row.existing` the record's values.
- `apply(scope, tx, rows)`: write the create and update rows inside the commit's transaction, in the order the entity needs, writing only the fields in `row.values`, and set `row.recordId` on created rows.
  A created row may stay without a record only when the adapter wrote it elsewhere and said so in a warning (a new item of a confirmed BOQ becomes a variation line).
  Throwing rolls the batch back.
- `usage(scope, tx, { created, updated })`: a sentence for people naming the record and its use ("Location B1-F2 has BOQ quantities assigned.") or null.
  Include records added under a created one after the import.
- `revert(scope, tx, { created, updated })`: delete `created`, restore each of `updated` to `before` (only those fields).

For the packages that follow:

- **BOQ items** (done, `apps/api/src/boq/boq-import.adapter.ts`): business key `code`; `read` reads contractor BOQs as the old importer did (`boq-import-rows.ts`: header synonyms as aliases, codes split over columns, descriptions continued below, lettered and unlabelled sub-items, "R/o" rate-only items, 1.10 stored as 1.1, totals, tax and notes left out, units normalised) and gives each item its parent code from the codes (1.2 under 1, A1 under A, EXV-1 under EXV-000, also under items already in the BOQ) unless a "Parent code" column names it; `definition` adds a quantity field per location of the project (matched by name or code, exactly), whose values set the item's allocation there; `check` refuses changes while the BOQ waits for approval, unknown parents and cycles, sub-items under a leaf with allocations, quantities per location above the quantity (and keeps allocations with work on them), and on a confirmed BOQ keeps contract fields and turns quantity and rate differences and new items into one draft variation (ADR 0012); `apply` writes in bulk, keeps paths, depths and leaves, and records the BOQ revision with the batch; `usage` refuses a submitted draft variation, items confirmed since, created items with sub-items, variation lines, bill lines or allocations other than the import's, and allocations with work; `revert` restores items and allocations and deletes the draft variation.
- **Allocations** (done, `apps/api/src/boq/allocation-import.adapter.ts`): composite business key (item code, location code, layer, chainage range, side); `fill` takes a blank range and side from the location, as assigning on screen does; `check` applies the rules shared with the screen (`allocation-rules.ts`): leaf items that are not cancelled, a range inside the location's, no quantity below the work done, and never more placed than the item's quantity (decreases count first, then additions in sheet order); `usage` refuses allocations with progress, measurements, bill lines, a baseline, period targets or review, activity links, observations, comments or tasks, and a restored quantity below the work done or above what is left of the item.
- **Activities**: business key `wbs`; an MS Project XML reader plus aliases cover the schedule file; `apply` writes dependencies after every activity exists and recalculates the schedule; `usage` refuses activities in a baseline or with progress.

### Consequences

- A new importable entity is an adapter; upload, mapping, validation, dry run, jobs, log and revert come with it.
- Sensitivity, permissions and tenant isolation are enforced once, in the engine.
- The old BOQ and schedule importers are replaced by adapters (backlog F1c), which paid back shortcut 5. A BOQ import has no "replace" mode any more (shortcut 85).
- Unconfirmed batches and their files are kept, a checked batch is confirmed only from its wizard, and the audit trail records batches rather than each record (shortcut 77).

## Addendum: activities on the engine (F1c, schedule)

Date: 2026-12-12.

### Decision

The schedule importer (`schedule-file.ts`, `POST .../schedule/import/preview` and `.../commit`, the schedule's own import screen) is gone; activities import through the engine with every behaviour it had.

- **Engine: a prepare step.** An adapter may implement `prepare(scope, rows, existing, db)`, which runs after cell validation and before business-key matching.
  It may rewrite a row's values, add input fields it derives, and push issues; it returns warnings for the whole batch, kept with the batch and shown with the dry run beside the ignored-column warnings.
  So a file that says the same thing in other words is a skip, not an update: predecessors in another order, a finish given as a duration, summary dates the file leaves empty.
  `planRows` is now `validateRows` then `matchRows`, and matching compares every field a row holds, also fields the prepare step derived, system fields included (an activity's linked work).
- **Engine: dates.** A date cell is a real date, an Excel serial number, ISO text (with a time, as MS Project writes) or text such as "21-10-2026", "10 Nov 2026" or "Thu 01-10-26".
  Numeric text is read day first or month first by the project's date order setting (`scheduleDateOrder`, ADR 0010), which every import of the project now reads (`ImportScope.dateOrder`).
- **Engine: readers per entity.** A reader may name the entities it serves (`entities`); the MS Project reader serves activities only, so other imports still answer "Upload .xlsx or .xls".
  Stored files keep their type (`application/xml` for XML).
  The web wizard takes the formats it accepts (`formats`): the schedule page offers Excel or MS Project (XML).
- **MS Project reader** (`readers/msproject.reader.ts`): one sheet, "Tasks", with MS Project's column names as headers: Unique ID, WBS (the outline number without a WBS code), Name, Start, Finish, Predecessors written MS Project style with type and lag in days ("1.1SS+1d"; lags are tenths of a minute over an 8-hour day), Resource Names (the first assigned resource) and one column per custom field with an alias, so "Location" and "BOQ items" fields link activities as before.
  The project summary task and blank tasks are left out; a link to a task not in the file reads "UID 99" and becomes a warning.
- **Activity definition.** Input fields `duration` (calendar days; gives a missing finish), `location` and `boqItems` join it, read by imports and templates but not exported; the response-only `linkedValue` of the old preview is gone.
  The adapter adds `externalId` ("Unique ID", the MS Project task id) for imports only, and the system field `linkedWork`: the allocations an activity is linked to, with their weights, as one text.
- **Activity adapter** (`schedule/activity-import.adapter.ts`, rules in `schedule/activity-rows.ts`):
  - Business key `wbs`.
    Rows lie over the activities already in the schedule: a parent or predecessor may be a saved activity, and an update that leaves out a column keeps the saved value.
  - Prepare: finish from duration; a non-summary needs a start and a finish, in order; summaries (activities with activities under them, by dotted code) span their activities and drop links with a warning; predecessors kept when they name another activity of the file or the schedule, else skipped with a warning; activities on a dependency loop are errors; location and BOQ items must name a location (code or name path) and items of the project, and naming work not yet assigned is a warning ("has no value").
  - Prepare resolves location and items to allocations as `linkedWork`, keeping the weight of links the file keeps, so a re-import links work assigned since the last one, replaces links set by hand, and changes nothing when the work is the same.
  - Apply writes activities, then dependencies once every activity exists, then links.
    The location and item texts are stored on the activity (`link_location`, `link_items`, migration `0033`) so a re-import naming the same ones in the same words is a skip; a revert restores them and the links with their weights.
  - After every apply and revert the outline of the whole schedule is worked out again: parents from codes, summaries, summary dates, and `sort` in outline order of the codes, which the schedule screen now also orders by.
    Projected dates, slack and the critical path follow on the next read (ADR 0014).
  - Usage refuses a revert when a created activity is in a baseline or a closed period's report, has progress on its linked work, actual dates, observations, tasks or comments, or activities were added under it or linked to it after the import.
  - The MS Project summary flag is not read: in MS Project a task is a summary exactly when it has subtasks, which the outline numbers show (the reader falls back to the outline number when a task has no WBS code).

### Consequences

- Schedule imports get the engine's mapping, saved mappings, per-cell errors, background jobs, import log and revert.
- A file may update part of a schedule; rows with errors are left out and the rest import, where the old importer refused the whole file.
- Durations are calendar days and MS Project lags assume an 8-hour day, and the outline comes from dotted codes only (shortcut 86).
