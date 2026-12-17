/**
 * The import engine's pure steps (domain model 20.2, ADR 0021): where the header is, which column fills which field,
 * and what each data row does. No database: the service feeds in the file's cells and the existing records.
 */
import {
  businessKeyOf,
  decimal,
  type DefinitionContext,
  type EntityDefinition,
  type FieldDef,
  fieldHeader,
  type ImportIssue,
  importFields,
  isBlocking,
  matchColumns,
  SENSITIVITY_TAGS,
  seesDefinedField,
  type SensitivityTag,
  validateRow,
} from "@pmis/shared";
import type { ExistingRecord, Label, PlannedRow, RowFill, SourceRow } from "./adapter";
import type { ImportCell, ImportTable } from "./readers/reader";

/** Rows from the top of a sheet searched for the header row. */
const HEADER_SEARCH_ROWS = 30;

/** Header text as matched: lower case, punctuation and runs of spaces as one space (as matchColumns compares). */
export const normHeader = (s: string) => s.toLowerCase().replace(/[^a-z0-9.#]+/g, " ").trim();

/** Header cells of a row as text. */
export const headerCells = (table: ImportTable, row: number): (string | null)[] => (table.texts[row] ?? []).map((t) => (t === null ? null : t.trim() || null));

/** How many fields a row's cells name as headers, counting fields of every sensitivity so a hidden column still marks the header. */
function headerScore(def: EntityDefinition, headers: (string | null)[], label: Label): number {
  return Object.keys(matchColumns(def, headers, label, SENSITIVITY_TAGS)).length;
}

/**
 * The sheet and header row that look most like the entity: the row naming the most fields, in the first rows of each
 * sheet. Earlier sheets and rows win ties; with no match at all, the first row of the first sheet with data.
 */
export function detectLayout(def: EntityDefinition, sheets: { name: string; table: ImportTable }[], label: Label): { sheet: string; headerRow: number } {
  let best: { sheet: string; headerRow: number; score: number } | null = null;
  for (const { name, table } of sheets) {
    if (!table.rows.length) continue;
    for (let r = 0; r < Math.min(table.rows.length, HEADER_SEARCH_ROWS); r++) {
      const score = headerScore(def, headerCells(table, r), label);
      if (!best || score > best.score) best = { sheet: name, headerRow: r, score };
    }
  }
  return best ? { sheet: best.sheet, headerRow: best.headerRow } : { sheet: sheets[0]?.name ?? "", headerRow: 0 };
}

/**
 * Field key to column for a header row: the person's saved mapping first (a field takes the column whose header is
 * the one it was mapped to last time, unless that header is exactly another field's label), then labels and aliases. Each column fills one field; only fields the role
 * sees are mapped. Columns in `exactOnly` match a label or alias only exactly (ImportTable.exactColumns).
 */
export function suggestMapping(def: EntityDefinition, headers: (string | null)[], label: Label, visible: readonly SensitivityTag[], saved: Record<string, string> | null, exactOnly: readonly number[] = []): Record<string, number> {
  const fields = importFields(def, visible);
  const out: Record<string, number> = {};
  const used = new Set<number>();
  const norm = headers.map((h) => (h === null ? null : normHeader(h)));
  const labels = new Map(fields.map((f) => [normHeader(fieldHeader(f, label)), f.key]));
  for (const f of fields) {
    const want = saved?.[f.key];
    // A header that is exactly another field's label is that field (a re-imported export), whatever was saved before.
    if (!want || (labels.has(want) && labels.get(want) !== f.key)) continue;
    const c = norm.findIndex((h, i) => h === want && !used.has(i));
    if (c >= 0) {
      out[f.key] = c;
      used.add(c);
    }
  }
  const rest = headers.map((h, i) => (used.has(i) ? null : h));
  const matched = matchColumns({ ...def, fields: fields.filter((f) => out[f.key] === undefined) }, rest, label, visible, exactOnly);
  return { ...out, ...matched };
}

/** Columns whose header names a field the role does not see: they are never read, and the dry run says so. */
export function ignoredColumns(def: EntityDefinition, headers: (string | null)[], label: Label, visible: readonly SensitivityTag[]): { column: number; header: string }[] {
  const seen = new Set(importFields(def, visible).map((f) => f.key));
  const all = matchColumns(def, headers, label, SENSITIVITY_TAGS);
  return Object.entries(all)
    .filter(([key]) => !seen.has(key))
    .map(([, column]) => ({ column, header: headers[column] ?? "" }))
    .sort((a, b) => a.column - b.column);
}

/**
 * Columns whose header names a field the role does not see, of any source (an amount column too, though no import
 * reads it), so the mapping step's sample leaves their cells out (ADR 0019).
 */
export function hiddenColumns(def: EntityDefinition, headers: (string | null)[], label: Label, visible: readonly SensitivityTag[]): Set<number> {
  const all = { ...def, fields: def.fields.map((f) => ({ ...f, source: "input" as const })) };
  const hidden = new Set(def.fields.filter((f) => !seesDefinedField(f, visible)).map((f) => f.key));
  return new Set(Object.entries(matchColumns(all, headers, label, SENSITIVITY_TAGS)).flatMap(([key, col]) => (hidden.has(key) ? [col] : [])));
}

/**
 * What a mapping saves for next time: field key to the normalised header of its column. A column headed with the
 * field's own label is matched anyway and is not saved, so a re-imported export does not teach the person's next
 * file of another layout to put, say, a lone "Description" column into the description rather than the name.
 */
export function mappingToSave(def: EntityDefinition, mapping: Record<string, number>, headers: (string | null)[], label: Label): Record<string, string> {
  return Object.fromEntries(
    Object.entries(mapping).flatMap(([k, c]) => {
      const f = def.fields.find((x) => x.key === k);
      if (!headers[c] || (f && normHeader(headers[c]!) === normHeader(fieldHeader(f, label)))) return [];
      return [[k, normHeader(headers[c]!)]];
    }),
  );
}

/**
 * Problems with a mapping before any row is read: unknown or hidden fields, columns outside the header, a column used
 * twice, and business-key fields that are required but not mapped (rows could not be matched).
 */
export function mappingProblems(def: EntityDefinition, mapping: Record<string, number>, columns: number, label: Label, visible: readonly SensitivityTag[]): string[] {
  const fields = new Map(importFields(def, visible).map((f) => [f.key, f]));
  const problems: string[] = [];
  const byColumn = new Map<number, string>();
  for (const [key, col] of Object.entries(mapping)) {
    const f = fields.get(key);
    if (!f) {
      problems.push(`"${key}" is not a column this file can fill.`);
      continue;
    }
    if (!Number.isInteger(col) || col < 0 || col >= columns) problems.push(`${fieldHeader(f, label)} is mapped to a column the sheet does not have.`);
    else if (byColumn.has(col)) problems.push(`${fieldHeader(f, label)} and ${byColumn.get(col)} are mapped to the same column.`);
    else byColumn.set(col, fieldHeader(f, label));
  }
  for (const k of def.businessKey) {
    const f = fields.get(k);
    if (f?.required && mapping[k] === undefined) problems.push(`Map a column to ${fieldHeader(f, label)}: rows are matched to existing records by it.`);
  }
  return problems;
}

/** The template's guidance row (each filled cell starts "Required." or "Optional."), skipped as data. */
export function isGuidanceRow(cells: (string | null)[]): boolean {
  const filled = cells.filter((c): c is string => !!c && c.trim() !== "");
  return filled.length > 0 && filled.every((c) => /^(required|optional)\./i.test(c.trim()));
}

const isBlank = (v: unknown) => v === null || v === undefined || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);

/** Whether two values of a field are the same value: decimals by value, lists as sets, references in any case, empty as empty. */
export function sameValue(field: FieldDef, a: unknown, b: unknown): boolean {
  if (isBlank(a) || isBlank(b)) return isBlank(a) && isBlank(b);
  switch (field.type) {
    case "integer":
    case "quantity":
    case "money":
      try {
        return decimal.cmp(String(a), String(b)) === 0;
      } catch {
        return String(a) === String(b);
      }
    case "enum_list": {
      const set = (v: unknown) => [...new Set((Array.isArray(v) ? v : String(v).split(",")).map((x) => String(x).trim()))].sort().join("\u0000");
      return set(a) === set(b);
    }
    case "boolean":
      return Boolean(a) === Boolean(b);
    case "date":
      return String(a).slice(0, 10) === String(b).slice(0, 10);
    default:
      // A reference names another record by its business key, which matches in any case.
      return field.references ? String(a).trim().toLowerCase() === String(b).trim().toLowerCase() : String(a).trim() === String(b).trim();
  }
}

/** The business key as people read it: the key fields' values joined by " / ". */
export function displayKey(def: EntityDefinition, values: Record<string, unknown>): string {
  return def.businessKey
    .map((k) => values[k])
    .filter((v) => !isBlank(v))
    .map(String)
    .join(" / ");
}

export interface PlanInput {
  definition: EntityDefinition;
  context: DefinitionContext & { label: Label };
  visible: readonly SensitivityTag[];
  table: ImportTable;
  headerRow: number;
  mapping: Record<string, number>;
  existing: readonly ExistingRecord[];
  /** The adapter's fill for blank values a new record takes from elsewhere, applied before matching. */
  fill?: RowFill;
  /** The records of the sheet when the adapter reads it itself (ImportAdapter.read); otherwise one per data row. */
  source?: readonly SourceRow[];
}

/** The cell of a field: displayed text for text fields (so "1.10" keeps its zero), the value otherwise. */
function cellOf(field: FieldDef, table: ImportTable, row: number, col: number): ImportCell {
  const v = table.rows[row]?.[col] ?? null;
  if (field.type === "text" && v !== null) return table.texts[row]?.[col] ?? v;
  return v;
}

/** A data row after cell validation: the cells as written, the validated values (null when a cell failed) and its issues. */
export interface ValidatedRow {
  rowNumber: number;
  /** The mapped cells as written, by field key. */
  cells: Record<string, unknown>;
  /**
   * Validated values by field key: only mapped fields the role sees. An adapter's prepare step may change them and add
   * input fields it derives (a finish from a duration). Null when a cell failed validation.
   */
  row: Record<string, unknown> | null;
  issues: ImportIssue[];
  /** Not a record (a total, a note the adapter's read left out): the reason. */
  ignored?: string;
}

/**
 * Validates every data row under the header against the definition (only mapped fields the role sees). Empty rows
 * and the template's guidance row are left out.
 */
export function validateRows(input: Omit<PlanInput, "existing">): ValidatedRow[] {
  const { definition: def, context, visible, table, headerRow, mapping } = input;
  if (input.source) return validateSource(input, input.source);
  const fields = importFields(def, visible).filter((f) => mapping[f.key] !== undefined);
  const mapped = { ...def, fields };
  const out: ValidatedRow[] = [];
  for (let r = headerRow + 1; r < table.rows.length; r++) {
    const cells = fields.map((f) => cellOf(f, table, r, mapping[f.key]!));
    if (cells.every((c) => isBlank(c))) continue;
    if (r === headerRow + 1 && isGuidanceRow(fields.map((f) => table.texts[r]?.[mapping[f.key]!] ?? null))) continue;
    const raw = Object.fromEntries(fields.map((f, i) => [f.key, cells[i]]));
    const res = validateRow(mapped, raw, { ...context, visible });
    out.push({
      rowNumber: r + 1,
      cells: raw,
      row: res.ok ? (input.fill ? input.fill(res.value) : res.value) : null,
      issues: res.ok ? [] : res.issues.map((i) => ({ field: i.field, column: mapping[i.field] ?? null, message: i.message })),
    });
  }
  return out;
}

/** The records an adapter read, validated: each gives the fields it holds (mapped ones, and any the reading filled). */
function validateSource(input: Omit<PlanInput, "existing">, source: readonly SourceRow[]): ValidatedRow[] {
  const { definition: def, context, visible, mapping } = input;
  const inputs = importFields(def, visible);
  return source.map((src) => {
    const notes = (src.issues ?? []).map((i) => ({ ...i, column: i.column ?? (i.field ? (mapping[i.field] ?? null) : null) }));
    const fields = inputs.filter((f) => f.key in src.cells);
    const raw = Object.fromEntries(fields.map((f) => [f.key, src.cells[f.key] ?? null]));
    // A row left out keeps the cells the role sees, only for showing which row it was; it is never planned.
    if (src.ignored !== undefined) return { rowNumber: src.rowNumber, cells: raw, row: null, issues: notes, ignored: src.ignored };
    const res = validateRow({ ...def, fields }, raw, { ...context, visible });
    return {
      rowNumber: src.rowNumber,
      cells: raw,
      row: res.ok ? (input.fill ? input.fill(res.value) : res.value) : null,
      issues: [...(res.ok ? [] : res.issues.map((i) => ({ field: i.field, column: mapping[i.field] ?? null, message: i.message }))), ...notes],
    };
  });
}

/** Validated rows that may be planned: not left out, every cell valid, no error. */
export const plannable = (v: ValidatedRow): v is ValidatedRow & { row: Record<string, unknown> } => v.row !== null && !v.ignored && !v.issues.some(isBlocking);

/**
 * Plans validated rows: matches each to an existing record by business key and decides create, update (only changed
 * fields), skip (nothing changes) or error. A row with issues is an error row showing its cells as written.
 */
export function matchRows(input: Omit<PlanInput, "table" | "headerRow">, validated: readonly ValidatedRow[]): PlannedRow[] {
  const { definition: def, context, visible, mapping } = input;
  const label = context.label;
  const inputs = importFields(def, visible);
  const required = inputs.filter((f) => f.required);
  // Fields a row can change: input fields, and fields the adapter's prepare step derives (an activity's linked work).
  const comparable = def.fields.filter((f) => f.source !== "computed" && seesDefinedField(f, visible));
  const columnOf = (key: string) => mapping[key] ?? null;

  const existing = new Map<string, ExistingRecord[]>();
  for (const r of input.existing) {
    const k = businessKeyOf(def, r.values);
    existing.set(k, [...(existing.get(k) ?? []), r]);
  }
  const seen = new Map<string, number>();
  const out: PlannedRow[] = [];

  for (const v of validated) {
    if (v.ignored !== undefined) {
      // The cells as written, so the screen shows which row was left out; nothing of it is saved.
      out.push({ rowNumber: v.rowNumber, action: "skip", businessKey: "", matchKey: "", values: v.cells, row: {}, recordId: null, before: null, existing: null, issues: [{ field: "", column: null, message: v.ignored, level: "warning" }, ...v.issues], ignored: true });
      continue;
    }
    const row = v.row ?? {};
    const plan: PlannedRow = { rowNumber: v.rowNumber, action: "error", businessKey: "", matchKey: "", values: {}, row, recordId: null, before: null, existing: null, issues: [...v.issues] };
    out.push(plan);
    if (!plannable(v)) {
      // The cells as written, so the screen shows what is wrong where.
      plan.values = v.cells;
      plan.businessKey = displayKey(def, v.row ?? v.cells);
      continue;
    }
    plan.businessKey = displayKey(def, row);
    plan.matchKey = businessKeyOf(def, row);

    const first = seen.get(plan.matchKey);
    if (first !== undefined) {
      plan.issues.push({ field: def.businessKey[0] ?? "", column: columnOf(def.businessKey[0] ?? ""), message: `Row ${first} has the same ${keyHeaders(def, label)}; each row must be different.` });
      plan.values = { ...row };
      continue;
    }
    seen.set(plan.matchKey, plan.rowNumber);

    const matches = existing.get(plan.matchKey) ?? [];
    if (matches.length > 1) {
      plan.issues.push({ field: "", column: null, message: `${matches.length} existing records have this ${keyHeaders(def, label)}, so the row cannot tell which to update.` });
      plan.values = { ...row };
      continue;
    }
    const match = matches[0];
    if (!match) {
      for (const f of required.filter((x) => !(x.key in row) && mapping[x.key] === undefined)) plan.issues.push({ field: f.key, column: null, message: `${fieldHeader(f, label)} is required for a new record; map a column to it.` });
      plan.values = { ...row };
      if (plan.issues.some(isBlocking)) continue;
      plan.action = "create";
      continue;
    }
    plan.recordId = match.id;
    plan.existing = match.values;
    // Every field the row holds: the mapped ones, and any the adapter's prepare step derived.
    const changed = comparable.filter((f) => f.key in row && !sameValue(f, row[f.key], match.values[f.key]));
    if (!changed.length) {
      plan.action = "skip";
      plan.values = { ...row };
      continue;
    }
    plan.action = "update";
    plan.values = Object.fromEntries(changed.map((f) => [f.key, row[f.key]]));
    plan.before = Object.fromEntries(changed.map((f) => [f.key, match.values[f.key] ?? null]));
  }
  return out;
}

/** Validates and plans every data row (validateRows, then matchRows), for entities without a prepare step. */
export function planRows(input: PlanInput): PlannedRow[] {
  return matchRows(input, validateRows(input));
}

/** The business key's headers, for messages ("code", "name"). */
function keyHeaders(def: EntityDefinition, label: Label): string {
  return def.businessKey
    .map((k) => def.fields.find((f) => f.key === k))
    .filter((f): f is FieldDef => !!f)
    .map((f) => fieldHeader(f, label).toLowerCase())
    .join(" and ");
}

/** Rows that gained errors (from the adapter's check) become error rows, keeping their values for the log. Warnings do not. */
export function settle(rows: PlannedRow[]): void {
  for (const r of rows) {
    if (!r.issues.some(isBlocking) || r.action === "error") continue;
    r.action = "error";
    r.values = { ...r.row };
    r.before = null;
  }
}

export function countActions(rows: readonly PlannedRow[]) {
  const counts = { create: 0, update: 0, skip: 0, error: 0 };
  for (const r of rows) counts[r.action]++;
  return counts;
}
