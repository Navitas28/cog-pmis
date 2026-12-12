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
